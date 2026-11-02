import React from "react";
import { View } from "react-native";
import { ThemedText } from "@/components/ThemedText";
import type { SignoffDraft } from "@/lib/signoff-store";
import { Action, Notice, receiptDisclaimer, Section } from "./SignoffUI";
import { SignoffFiles } from "./SignoffFiles";
import { signoffStyles as s } from "./styles";

export function SignoffReview({
  draft,
  busy,
  submit,
  edit,
}: {
  draft: SignoffDraft;
  busy: boolean;
  submit: (send: boolean) => void;
  edit: () => void;
}) {
  const p = draft.payload;
  return (
    <View style={{ gap: 18 }}>
      <Notice
        title="Review before submission"
        text="This exact content and recipient will be frozen at submission. Editing any field requires a fresh review. No files have been uploaded by this review."
      />
      <Section title={p.title}>
        <ThemedText style={s.eyebrow}>
          {p.direction === "architect_to_contractor"
            ? "CONFIRMATION"
            : "DEMANDE"}
        </ThemedText>
        <ThemedText selectable>{p.description}</ThemedText>
      </Section>
      <Section title="Submission summary">
        <ThemedText style={s.label}>Project · {draft.projectName}</ThemedText>
        <ThemedText selectable style={s.small}>
          Project ID · {draft.projectId}
        </ThemedText>
        <ThemedText selectable style={s.label}>
          Recipient · {p.recipient_email}
        </ThemedText>
        <ThemedText style={s.small}>
          Company ID · {p.contractor_id}
          {"\n"}
          {p.contractor_contact_id === null
            ? "Company email"
            : `Contact #${p.contractor_contact_id}`}
        </ThemedText>
        <ThemedText style={s.small}>
          F&F · {p.ff_item_id ? `#${p.ff_item_id} · reference only` : "None"}
        </ThemedText>
        <ThemedText style={s.label}>
          BON POUR ACCORD ·{" "}
          {p.is_authorized ? "ON — stamp will be applied" : "Off"}
        </ThemedText>
        <ThemedText style={s.small}>
          {draft.files.length} attachment(s)
        </ThemedText>
        <SignoffFiles files={draft.files} />
        <ThemedText selectable style={s.small}>
          Submission identity · {p.request_key}
        </ThemedText>
      </Section>
      <Notice
        title="What happens next"
        text="Save only uploads your files and saves in ARCHIDOC without sending an email. Send now uploads, saves and requests email dispatch to the exact recipient above. Neither action runs in the background or on reconnect."
      />
      <ThemedText style={s.small}>{receiptDisclaimer}</ThemedText>
      <Action
        label={busy ? "Saving submission…" : "Save only · no email"}
        disabled={busy}
        onPress={() => submit(false)}
      />
      <Action
        label={busy ? "Please wait…" : `Send now · ${p.recipient_email}`}
        disabled={busy}
        onPress={() => submit(true)}
      />
      <Action
        secondary
        label="Edit draft · review again"
        disabled={busy}
        onPress={edit}
      />
    </View>
  );
}
