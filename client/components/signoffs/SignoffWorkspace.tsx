import React, { useCallback, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { useNavigation, usePreventRemove } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ThemedText } from "@/components/ThemedText";
import { useTheme } from "@/hooks/useTheme";
import type { RootStackParamList } from "@/navigation/RootStackNavigator";
import {
  newSignoffDraft,
  pickSignoffFile,
  takeSignoffPhoto,
  signoffApi,
  signoffStore,
} from "@/lib/signoff-api";
import type { SignoffDraft } from "@/lib/signoff-store";
import { translateSignoffDescription } from "@/lib/signoff-translation";
import { getApiUrl } from "@/lib/query-client";
import {
  canSendSignoff,
  signoffPayloadSchema,
  type SignoffRecord,
} from "../../../shared/signoffs";
import { SignoffForm } from "./SignoffForm";
import { SignoffReview } from "./SignoffReview";
import { SignoffHistory } from "./SignoffHistory";
import { SignoffDetail } from "./SignoffDetail";
import { SignoffFiles } from "./SignoffFiles";
import { Action, errorMessage, Notice, Section, Sheet } from "./SignoffUI";
import { signoffStyles as s } from "./styles";

type Mode = "form" | "review" | "history" | "detail";

export function SignoffWorkspace({
  projectId,
  projectName,
}: {
  projectId: string;
  projectName: string;
}) {
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [draft, setDraft] = useState(() =>
    newSignoffDraft(projectId, projectName),
  );
  const [mode, setMode] = useState<Mode>("form");
  const [record, setRecord] = useState<SignoffRecord | null>(null);
  const [dirty, setDirty] = useState(false);
  const [storageIssue, setStorageIssue] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [translation, setTranslation] = useState<{
    localId: string;
    original: string;
    text: string;
  } | null>(null);
  const [revision, setRevision] = useState(0);
  const [exitConfirmation, setExitConfirmation] = useState(false);
  const [originalRecoveryConfirmed, setOriginalRecoveryConfirmed] =
    useState(false);
  const pendingExit = useRef<(() => void) | null>(null);
  const inFlight = useRef(false);
  const scroll = useRef<ScrollView>(null);

  const move = (next: Mode) => {
    setMode(next);
    scroll.current?.scrollTo({ y: 0, animated: false });
  };
  const requestLeave = useCallback(
    (action: () => void) => {
      if (inFlight.current) {
        setError(
          "An operation is in progress. Stay on this screen until its outcome is recorded.",
        );
        return;
      }
      if (dirty || storageIssue) {
        pendingExit.current = action;
        setExitConfirmation(true);
      } else action();
    },
    [dirty, storageIssue],
  );
  usePreventRemove(dirty || storageIssue || busy, ({ data }) =>
    requestLeave(() => navigation.dispatch(data.action)),
  );

  // Synchronous ref closes the gap before React disables controls after a tap.
  const transact = async <T,>(work: () => Promise<T>): Promise<T> => {
    if (inFlight.current)
      throw new Error("An operation is already in progress.");
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      return await work();
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  const run = (work: () => Promise<unknown>) => {
    if (inFlight.current) return;
    void transact(work).catch((e) => {
      setError(errorMessage(e));
      scroll.current?.scrollTo({ y: 0, animated: false });
    });
  };
  const change = (next: SignoffDraft) => {
    if (inFlight.current || draft.frozen) return;
    setDraft(next);
    setDirty(true);
    setSaved(false);
    setError("");
    if (mode === "review") move("form");
  };
  const persist = async () => {
    try {
      const next = await signoffStore.saveDraft(draft);
      setDraft(next);
      setDirty(false);
      setStorageIssue(false);
      setSaved(true);
      setRevision((v) => v + 1);
      return next;
    } catch (e) {
      setStorageIssue(true);
      setSaved(false);
      throw new Error(
        `Device save failed. Your entered content is still on this screen. Do not leave without saving or explicitly discarding it.\n${errorMessage(e)}`,
      );
    }
  };
  const review = () =>
    run(async () => {
      const validation = signoffPayloadSchema.safeParse(draft.payload);
      if (!validation.success) {
        const names: Record<string, string> = {
          title: "Title",
          description: "Description",
          contractor_id: "Company",
          recipient_email: "Recipient email",
        };
        throw new Error(
          `Complete the required fields before review:\n${validation.error.issues.map((issue) => `${names[String(issue.path[0])] ?? issue.path[0]}: ${issue.message}`).join("\n")}`,
        );
      }
      if (draft.files.length > 5)
        throw new Error("A sign-off can include at most five files.");
      await persist();
      move("review");
    });
  const recoverLocalState = async () => {
    try {
      const retained = await signoffStore.get(draft.localId);
      if (retained?.projectId === projectId && retained.frozen) {
        setDraft(retained);
        setDirty(false);
        setStorageIssue(false);
        if (retained.remote) {
          setRecord(retained.remote);
          move("detail");
        } else move("form");
      }
    } catch {
      setStorageIssue(true);
    }
  };
  const submit = (sendNow: boolean, recovering = false) =>
    run(async () => {
      if (!recovering && mode !== "review")
        throw new Error("Review this instruction before submission.");
      if (recovering && (!draft.frozen || sendNow !== draft.payload.send_now))
        throw new Error("Only the original frozen submission can be resumed.");
      try {
        const next = await signoffStore.submit(draft.localId, sendNow);
        if (next.projectId !== projectId)
          throw new Error("Project mismatch. Submission was not opened.");
        setDraft(next);
        setDirty(false);
        setStorageIssue(false);
        setRevision((v) => v + 1);
        if (next.remote) {
          setRecord(next.remote);
          move("detail");
        }
      } catch (e) {
        await recoverLocalState();
        throw e;
      } finally {
        setOriginalRecoveryConfirmed(false);
      }
    });
  const openLocal = (id: string) =>
    requestLeave(() =>
      run(async () => {
        const next = await signoffStore.get(id);
        if (!next || next.projectId !== projectId)
          throw new Error(
            "This saved instruction is not available in this project.",
          );
        setDraft(next);
        setDirty(false);
        setStorageIssue(false);
        setSaved(false);
        setError("");
        if (next.remote) {
          setRecord(next.remote);
          move("detail");
        } else {
          setRecord(null);
          move("form");
        }
      }),
    );
  const openRemote = (id: number) =>
    requestLeave(() =>
      run(async () => {
        const next = await signoffApi.detail(projectId, id);
        setRecord(next);
        setDirty(false);
        setStorageIssue(false);
        move("detail");
      }),
    );
  const send = async (current: SignoffRecord) =>
    transact(async () => {
      if (current.project_id !== projectId)
        throw new Error("Project mismatch.");
      // All checks and dispatches occur only after the explicit confirmation.
      if (draft.remote?.id === current.id && draft.projectId === projectId) {
        try {
          const next = await signoffStore.sendSaved(draft.localId);
          setDraft(next);
          setRevision((v) => v + 1);
          if (!next.remote)
            throw new Error("Reconcile this submission before sending.");
          setRecord(next.remote);
          return next.remote;
        } catch (e) {
          await recoverLocalState();
          throw e;
        }
      }
      const latest = await signoffApi.detail(projectId, current.id);
      if (!canSendSignoff(latest)) {
        setRecord(latest);
        return latest;
      }
      try {
        const next = await signoffApi.send(projectId, current.id);
        setRecord(next);
        return next;
      } catch (e) {
        // Read status only after an ambiguous outcome, never repeat the POST.
        try {
          setRecord(await signoffApi.detail(projectId, current.id));
        } catch {
          /* retain last known record */
        }
        throw e;
      }
    }).catch((e) => {
      setError(errorMessage(e));
      scroll.current?.scrollTo({ y: 0, animated: false });
      throw e;
    });
  const newDraft = () =>
    requestLeave(() => {
      setDraft(newSignoffDraft(projectId, projectName));
      setDirty(false);
      setStorageIssue(false);
      setRecord(null);
      setError("");
      setSaved(false);
      move("form");
    });
  const showHistory = () =>
    requestLeave(() => {
      setDirty(false);
      setStorageIssue(false);
      setError("");
      setRevision((v) => v + 1);
      move("history");
    });
  return (
    <KeyboardAvoidingView
      style={[s.page, { backgroundColor: theme.backgroundRoot }]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <View
        style={[
          s.header,
          {
            paddingTop: insets.top + 12,
            borderColor: theme.border,
            backgroundColor: theme.backgroundDefault,
          },
        ]}
      >
        <View style={s.spread}>
          <Action
            secondary
            label="Back"
            disabled={busy}
            onPress={() => navigation.goBack()}
          />
          <ThemedText style={s.eyebrow}>SITE RECORD</ThemedText>
        </View>
        <ThemedText style={s.title}>Site sign-off</ThemedText>
        <ThemedText style={s.small}>
          {projectName} · project fixed for this instruction
        </ThemedText>
      </View>
      <ScrollView
        ref={scroll}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          s.content,
          { paddingBottom: insets.bottom + 32 },
        ]}
      >
        <View style={s.row}>
          <Action
            secondary
            disabled={busy}
            label="Drafts & history"
            onPress={showHistory}
          />
          <Action
            secondary
            disabled={busy}
            label="New instruction"
            onPress={newDraft}
          />
        </View>
        {error ? (
          <Notice error title="Action not completed" text={error} />
        ) : null}
        {storageIssue ? (
          <Notice
            error
            title="Not safely saved · exit protection on"
            text="Your entered state has been retained. Retry Save on device. Leaving requires an explicit discard confirmation."
          />
        ) : null}
        {busy ? (
          <Notice
            title="Recording this operation…"
            text="Keep this screen open. Repeated presses are blocked."
          />
        ) : null}
        {mode === "history" ? (
          <SignoffHistory
            projectId={projectId}
            revision={revision}
            openLocal={openLocal}
            openRemote={openRemote}
            busy={busy}
          />
        ) : null}
        {mode === "form" && !draft.frozen ? (
          <>
            <SignoffForm
              draft={draft}
              change={change}
              busy={busy}
              translateDescription={() =>
                run(async () => {
                  if (draft.frozen) return;
                  const original = draft.payload.description;
                  const text = await translateSignoffDescription(
                    getApiUrl(),
                    original,
                  );
                  setTranslation({ localId: draft.localId, original, text });
                })
              }
              takePhoto={() =>
                run(async () => {
                  if (draft.frozen || draft.files.length >= 5)
                    throw new Error(
                      "Only editable drafts with fewer than five files can add photos.",
                    );
                  const file = await takeSignoffPhoto();
                  if (!file) return;
                  const next = { ...draft, files: [...draft.files, file] };
                  // Keep the photo visible and protected by the unsaved-exit
                  // guard even if durable draft storage fails.
                  setDraft(next);
                  setDirty(true);
                  setSaved(false);
                  try {
                    const retained = await signoffStore.saveDraft(next);
                    setDraft(retained);
                    setDirty(false);
                    setStorageIssue(false);
                    setSaved(true);
                    setRevision((v) => v + 1);
                  } catch (e) {
                    setStorageIssue(true);
                    throw new Error(
                      `Photo retained on this screen. Save on device before leaving. ${errorMessage(e)}`,
                    );
                  }
                })
              }
              addFile={() =>
                run(async () => {
                  if (draft.files.length >= 5)
                    throw new Error("Five files maximum.");
                  const file = await pickSignoffFile();
                  if (file) {
                    setDraft({ ...draft, files: [...draft.files, file] });
                    setDirty(true);
                    setSaved(false);
                  }
                })
              }
            />
            {saved && !dirty ? (
              <Notice
                title="Saved on this device · not sent"
                text="No network or upload was needed. Find it under Drafts & history."
              />
            ) : null}
            <Action
              secondary
              disabled={busy}
              label={busy ? "Please wait…" : "Save on device · not sent"}
              onPress={() => run(persist)}
            />
            <Action
              disabled={busy}
              label="Review recipient & instruction"
              onPress={review}
            />
          </>
        ) : null}
        {mode === "review" ? (
          <SignoffReview
            draft={draft}
            busy={busy}
            submit={submit}
            edit={() => {
              if (!busy) move("form");
            }}
          />
        ) : null}
        {mode === "form" && draft.frozen ? (
          <>
            <Notice
              title={
                draft.attempted
                  ? "Frozen submission · outcome needs checking"
                  : "Not submitted · preparation incomplete"
              }
              text={
                draft.attempted
                  ? "Content and request identity are retained. There are no background sends. Check the original outcome or explicitly resume the original submission; never create a replacement for a timeout or conflict."
                  : "The instruction has not been submitted. Preparation or attachment upload stopped first. Your reviewed content and files are retained. Resume the original submission explicitly; do not create a replacement."
              }
            />
            <Section title={draft.payload.title}>
              <ThemedText selectable>{draft.payload.description}</ThemedText>
              <ThemedText style={s.label}>
                Recipient · {draft.payload.recipient_email}
              </ThemedText>
              <ThemedText style={s.small}>
                Type ·{" "}
                {draft.payload.direction === "architect_to_contractor"
                  ? "Confirmation"
                  : "Demande"}
                {"\n"}Original decision ·{" "}
                {draft.payload.send_now ? "Send now" : "Save only"}
                {"\n"}BON POUR ACCORD ·{" "}
                {draft.payload.is_authorized ? "On" : "Off"}
                {"\n"}F&F · {draft.payload.ff_item_id ?? "None"}
              </ThemedText>
              <SignoffFiles files={draft.files} />
              <ThemedText selectable style={s.small}>
                Identity · {draft.payload.request_key}
              </ThemedText>
            </Section>
            <Action
              secondary
              disabled={busy}
              label="Check original submission · no send"
              onPress={() =>
                run(async () => {
                  const next = await signoffStore.reconcile(draft.localId);
                  setDraft(next);
                  setRevision((v) => v + 1);
                  if (next.remote) {
                    setRecord(next.remote);
                    move("detail");
                  } else
                    setError(
                      "No server submission attempt was recorded. You can explicitly resume the original decision below.",
                    );
                })
              }
            />
            <Action
              disabled={busy}
              label={`Review & resume original ${draft.payload.send_now ? "Send now" : "Save only"}…`}
              onPress={() => setOriginalRecoveryConfirmed(true)}
            />
          </>
        ) : null}
        {mode === "detail" && record ? (
          <>
            <SignoffDetail
              key={`${record.project_id}:${record.id}`}
              initial={record}
              onSend={send}
            />
            {draft.remote?.id === record.id && draft.files.length ? (
              <Section title="Retained local files">
                <SignoffFiles files={draft.files} />
              </Section>
            ) : null}
          </>
        ) : null}
      </ScrollView>
      <Sheet
        visible={!!translation}
        title="Review French translation"
        onClose={() => setTranslation(null)}
      >
        <ThemedText style={s.small}>
          Check names, measurements and conditions. Applying replaces the
          description in this draft only; it does not save or send the
          instruction.
        </ThemedText>
        <ThemedText selectable>{translation?.text}</ThemedText>
        <Action
          label="Use French description"
          disabled={busy || draft.frozen}
          onPress={() => {
            if (!translation || busy || draft.frozen) return;
            if (
              translation.localId !== draft.localId ||
              translation.original !== draft.payload.description
            ) {
              setTranslation(null);
              setError(
                "The draft changed. Translate the current description again.",
              );
              return;
            }
            change({
              ...draft,
              payload: { ...draft.payload, description: translation.text },
            });
            setTranslation(null);
          }}
        />
        <Action
          secondary
          label="Keep original description"
          onPress={() => setTranslation(null)}
        />
      </Sheet>
      <Sheet
        visible={exitConfirmation}
        title="Leave without saving these changes?"
        onClose={() => {
          setExitConfirmation(false);
          pendingExit.current = null;
        }}
      >
        <ThemedText>
          Your entered content has not been safely saved. Stay here to retry, or
          explicitly discard the unsaved changes. Previously saved drafts and
          submission identities are retained.
        </ThemedText>
        <Action
          label="Stay and keep editing"
          onPress={() => {
            setExitConfirmation(false);
            pendingExit.current = null;
          }}
        />
        <Action
          secondary
          label="Discard unsaved changes and continue"
          onPress={() => {
            const action = pendingExit.current;
            pendingExit.current = null;
            setDirty(false);
            setStorageIssue(false);
            setExitConfirmation(false);
            action?.();
          }}
        />
      </Sheet>
      <Sheet
        visible={originalRecoveryConfirmed}
        title="Resume the frozen instruction?"
        onClose={() => {
          if (!busy) setOriginalRecoveryConfirmed(false);
        }}
      >
        <ThemedText style={s.label}>{draft.payload.title}</ThemedText>
        <ThemedText selectable>
          Recipient · {draft.payload.recipient_email}
        </ThemedText>
        <ThemedText>
          This reuses exactly the same content, project and request key. It may
          upload retained files and retry the original{" "}
          {draft.payload.send_now ? "create-and-send" : "save-only"} request
          only after checking any previous attempt. A 409 or 410 requires
          checking ARCHIDOC, not a new identity.
        </ThemedText>
        <Action
          disabled={busy}
          label={
            busy
              ? "Checking original submission…"
              : `Confirm original ${draft.payload.send_now ? "Send now" : "Save only"}`
          }
          onPress={() => submit(draft.payload.send_now, true)}
        />
      </Sheet>
    </KeyboardAvoidingView>
  );
}
