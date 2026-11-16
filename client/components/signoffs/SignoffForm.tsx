import React, { useState } from "react";
import { Platform, Pressable, Switch, TextInput, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { ThemedText } from "@/components/ThemedText";
import { useTheme } from "@/hooks/useTheme";
import { BrandColors } from "@/constants/theme";
import { signoffApi } from "@/lib/signoff-api";
import { filterSignoffRecipients } from "@/lib/signoff-recipient-search";
import type { SignoffDraft } from "@/lib/signoff-store";
import { fetchFF } from "@/lib/ff-api";
import { ffTitle } from "@/lib/ff-filters";
import {
  Action,
  errorMessage,
  LoadingRows,
  Notice,
  Section,
  Sheet,
} from "./SignoffUI";
import { SignoffFiles } from "./SignoffFiles";
import { signoffStyles as s } from "./styles";

export function SignoffForm({
  draft,
  change,
  busy,
  addFile,
  takePhoto,
  translateDescription,
}: {
  draft: SignoffDraft;
  change: (draft: SignoffDraft) => void;
  busy: boolean;
  addFile: () => void;
  takePhoto: () => void;
  translateDescription: () => void;
}) {
  const { theme } = useTheme();
  const [picker, setPicker] = useState<"recipients" | "ff" | null>(null);
  const [recipientSearch, setRecipientSearch] = useState("");
  const directory = useQuery({
    queryKey: ["signoff-recipients", draft.projectId],
    queryFn: () => signoffApi.recipients(draft.projectId),
    retry: false,
  });
  const ff = useQuery({
    queryKey: ["ff", draft.projectId],
    queryFn: () => fetchFF(draft.projectId),
    enabled: picker === "ff",
    retry: false,
  });
  const p = draft.payload;
  const recipients = filterSignoffRecipients(
    directory.data ?? [],
    recipientSearch,
  );
  const patch = (values: Partial<typeof p>) =>
    change({ ...draft, payload: { ...p, ...values } });
  const inputStyle = [
    s.input,
    {
      color: theme.text,
      borderColor: theme.border,
      backgroundColor: theme.backgroundSecondary,
    },
  ];
  const selectedCompany = directory.data?.find((c) => c.id === p.contractor_id);
  const selectedContact = selectedCompany?.contacts.find(
    (c) => c.id === p.contractor_contact_id,
  );
  return (
    <View style={{ gap: 18 }}>
      <Notice
        title="Local draft · not sent"
        text="Save on this device without a connection. Review the recipient and content before any server save or send. Files stay local until you explicitly choose Save only or Send now."
      />
      <Section title="01 / Instruction">
        <ThemedText style={s.label}>Type of sign-off</ThemedText>
        <View style={s.row}>
          {(
            ["architect_to_contractor", "contractor_to_architect"] as const
          ).map((direction, i) => (
            <View key={direction} style={{ flex: 1, minWidth: 125 }}>
              <Action
                disabled={busy}
                secondary={p.direction !== direction}
                label={i === 0 ? "Confirmation" : "Demande"}
                onPress={() => patch({ direction })}
              />
            </View>
          ))}
        </View>
        <ThemedText style={s.small}>
          {p.direction === "architect_to_contractor"
            ? "Confirm an architect's site instruction."
            : "Request a contractor response."}
        </ThemedText>
        <ThemedText style={s.label}>Title · required</ThemedText>
        <TextInput
          accessibilityLabel="Sign-off title"
          value={p.title}
          editable={!busy}
          maxLength={500}
          onChangeText={(title) => patch({ title })}
          placeholder="Describe the site instruction"
          placeholderTextColor={theme.textMuted}
          style={inputStyle}
        />
        <ThemedText style={s.small}>{p.title.length} / 500</ThemedText>
        <ThemedText style={s.label}>Description · required</ThemedText>
        <TextInput
          accessibilityLabel="Sign-off description"
          value={p.description}
          editable={!busy}
          maxLength={30000}
          multiline
          onChangeText={(description) => patch({ description })}
          placeholder="Record the instruction, location and any conditions."
          placeholderTextColor={theme.textMuted}
          style={[...inputStyle, s.multiline]}
        />
        <ThemedText style={s.small}>
          {p.description.length} / 30,000 · plain text
        </ThemedText>
        <Action
          secondary
          label="Translate to French"
          disabled={busy || !p.description.trim()}
          onPress={translateDescription}
        />
        <ThemedText style={s.small}>
          Requires a connection. Review the translation before replacing your
          description. Nothing is sent to the recipient.
        </ThemedText>
      </Section>
      <Section title="02 / Recipient">
        <Action
          secondary
          disabled={busy}
          label={
            p.recipient_email
              ? `${selectedCompany?.name ?? p.contractor_id}${selectedContact ? ` · ${selectedContact.name}` : ""}\n${p.recipient_email}`
              : "Choose a company or contact"
          }
          onPress={() => {
            setRecipientSearch("");
            setPicker("recipients");
          }}
        />
        <ThemedText style={s.small}>
          Choose the company email or a named contact. Email addresses cannot be
          overridden. Choices without an email are unavailable.
        </ThemedText>
        {directory.isError ? (
          <>
            <Notice
              error
              title="Directory unavailable"
              text={`${errorMessage(directory.error)}\nYour local draft can still be saved. Retry the directory to select a recipient.`}
            />
            <Action
              secondary
              label="Retry recipient directory"
              onPress={() => void directory.refetch()}
            />
          </>
        ) : null}
      </Section>
      <Section title="03 / Reference & approval">
        <Action
          secondary
          disabled={busy}
          label={
            p.ff_item_id
              ? `F&F reference #${p.ff_item_id}`
              : "Link an F&F item · optional"
          }
          onPress={() => setPicker("ff")}
        />
        {p.ff_item_id ? (
          <Action
            secondary
            disabled={busy}
            label="Remove F&F reference"
            onPress={() => patch({ ff_item_id: null })}
          />
        ) : null}
        <ThemedText style={s.small}>
          Reference only. Receipt does not mark an F&F item client-confirmed.
        </ThemedText>
        <View style={s.spread}>
          <View style={{ flex: 1, gap: 5 }}>
            <ThemedText style={s.label}>BON POUR ACCORD</ThemedText>
            <ThemedText style={s.small}>
              Apply the existing approval stamp explicitly. Off by default.
            </ThemedText>
          </View>
          <Switch
            accessibilityLabel="BON POUR ACCORD approval stamp"
            value={p.is_authorized}
            disabled={busy}
            onValueChange={(is_authorized) => patch({ is_authorized })}
            trackColor={{ true: BrandColors.accent }}
          />
        </View>
      </Section>
      <Section title={`04 / Attachments · ${draft.files.length} / 5`}>
        <ThemedText style={s.small}>
          PDF, JPEG, PNG or WebP · up to 15 MiB each. Tap a file to preview it
          locally.
        </ThemedText>
        <SignoffFiles
          files={draft.files}
          onRemove={
            busy
              ? undefined
              : (id) =>
                  change({
                    ...draft,
                    files: draft.files.filter((f) => f.id !== id),
                  })
          }
        />
        <Action
          secondary
          disabled={busy || draft.files.length >= 5}
          label="Add a file"
          onPress={addFile}
        />
        {Platform.OS !== "web" ? (
          <Action
            secondary
            disabled={busy || draft.files.length >= 5}
            label="Take photo"
            onPress={takePhoto}
          />
        ) : null}
      </Section>
      <Sheet
        visible={picker === "recipients"}
        title="Company or contact email"
        onClose={() => setPicker(null)}
        header={
          <TextInput
            value={recipientSearch}
            onChangeText={setRecipientSearch}
            placeholder="Search company, contact or email"
            placeholderTextColor={theme.textSecondary}
            accessibilityLabel="Search recipients"
            autoCapitalize="none"
            autoCorrect={false}
            clearButtonMode="while-editing"
            returnKeyType="search"
            style={inputStyle}
          />
        }
      >
        {directory.isLoading ? <LoadingRows /> : null}
        {directory.isError ? (
          <>
            <Notice
              error
              title="Unable to load recipients"
              text={`${errorMessage(directory.error)}\nNo address can be entered manually.`}
            />
            <Action label="Retry" onPress={() => void directory.refetch()} />
          </>
        ) : null}
        {directory.data?.length === 0 ? (
          <Notice
            title="No recipients available"
            text="Add an active company with an email in ARCHIDOC, then retry."
          />
        ) : null}
        {!!directory.data?.length && recipients.length === 0 ? (
          <Notice
            title="No matching recipients"
            text="Try another company, contact name or email address."
          />
        ) : null}
        {recipients.map((company) => (
          <View key={company.id} style={{ gap: 8 }}>
            <ThemedText style={s.heading}>{company.name}</ThemedText>
            {company.options.map((contact) => {
              const selected =
                p.contractor_id === company.id &&
                p.contractor_contact_id === contact.id;
              return (
                <Pressable
                  key={contact.id ?? "company"}
                  disabled={busy || !contact.email?.trim()}
                  accessibilityRole="button"
                  accessibilityState={{
                    disabled: !contact.email?.trim(),
                    selected,
                  }}
                  onPress={() => {
                    patch({
                      contractor_id: company.id,
                      contractor_contact_id: contact.id,
                      recipient_email: contact.email!,
                    });
                    setPicker(null);
                  }}
                  style={[
                    s.choice,
                    {
                      borderColor: selected ? BrandColors.accent : theme.border,
                    },
                    !contact.email?.trim() && s.disabled,
                  ]}
                >
                  <ThemedText style={s.label}>
                    {contact.name}
                    {selected ? " · Selected" : ""}
                  </ThemedText>
                  <ThemedText style={s.small}>
                    {contact.email?.trim() || "No email · unavailable"}
                  </ThemedText>
                </Pressable>
              );
            })}
          </View>
        ))}
      </Sheet>
      <Sheet
        visible={picker === "ff"}
        title="F&F reference · this project"
        onClose={() => setPicker(null)}
      >
        {ff.isLoading ? <LoadingRows /> : null}
        {ff.isError ? (
          <>
            <Notice
              error
              title="F&F unavailable"
              text="This reference is optional. Continue without it or retry."
            />
            <Action label="Retry F&F" onPress={() => void ff.refetch()} />
          </>
        ) : null}
        {ff.data?.items.length === 0 ? (
          <Notice title="No F&F items in this project" />
        ) : null}
        {ff.data?.items
          .filter((item) => item.projectId === draft.projectId)
          .map((item) => (
            <Action
              key={item.id}
              secondary
              label={`${item.itemCode ?? `#${item.id}`} · ${ffTitle(item)}`}
              onPress={() => {
                patch({ ff_item_id: item.id });
                setPicker(null);
              }}
            />
          ))}
      </Sheet>
    </View>
  );
}
