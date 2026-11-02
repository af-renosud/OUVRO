import React, { useRef, useState } from "react";
import { View } from "react-native";
import { ThemedText } from "@/components/ThemedText";
import {
  canSendSignoff,
  signoffPlainText,
  signoffStatus,
  type SignoffRecord,
} from "../../../shared/signoffs";
import {
  Action,
  dateLabel,
  errorMessage,
  Notice,
  receiptDisclaimer,
  Section,
  Sheet,
} from "./SignoffUI";
import { useSignoffDetail } from "./useSignoffDetail";
import { signoffStyles as s } from "./styles";

export function SignoffDetail({
  initial,
  onSend,
}: {
  initial: SignoffRecord;
  onSend: (record: SignoffRecord) => Promise<SignoffRecord>;
}) {
  const {
    record: r,
    setRecord,
    error: pollError,
    refresh,
  } = useSignoffDetail(initial);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const lock = useRef(false);
  const send = async () => {
    if (lock.current) return;
    lock.current = true;
    setSending(true);
    setError("");
    try {
      const next = await onSend(r);
      setRecord(next);
      if (next.delivery_status === "pending") {
        setError(
          "This sign-off is still saved but not sent. No dispatch has been confirmed. Check ARCHIDOC or the server integration before trying again.",
        );
      }
      setConfirm(false);
    } catch (e) {
      setError(errorMessage(e));
      setConfirm(false);
      refresh();
    } finally {
      lock.current = false;
      setSending(false);
    }
  };
  return (
    <View style={{ gap: 18 }}>
      <Notice
        title={signoffStatus(r)}
        text={`Tracking · ${r.tracking_code || `#${r.id}`}\nLifecycle · ${r.status}`}
      />
      {pollError ? (
        <>
          <Notice
            error
            title="Status refresh paused or delayed"
            text={`${pollError}\nLast known status is shown. Retrying with backoff while this screen is visible.`}
          />
          <Action secondary label="Refresh status" onPress={refresh} />
        </>
      ) : (
        <ThemedText style={s.small}>
          Status refreshes about every 5 seconds while visible and in the
          foreground.
        </ThemedText>
      )}
      {error ? (
        <Notice error title="Send was not confirmed" text={error} />
      ) : null}
      <Section title={signoffPlainText(r.title)}>
        <ThemedText style={s.eyebrow}>
          {r.direction === "architect_to_contractor"
            ? "CONFIRMATION"
            : "DEMANDE"}
        </ThemedText>
        <ThemedText selectable>
          {signoffPlainText(r.description_html)}
        </ThemedText>
        <ThemedText style={s.label}>
          To · {signoffPlainText(r.contractor_name ?? r.contractor_id)}
        </ThemedText>
        <ThemedText selectable>{r.recipient_email}</ThemedText>
        <ThemedText style={s.small}>
          BON POUR ACCORD · {r.is_authorized ? "On" : "Off"}
          {"\n"}F&F reference · {r.ff_item_id ?? "None"}
          {"\n"}Attachments · {r.attachment_count}
          {"\n"}Created · {dateLabel(r.created_at)}
          {"\n"}Sent · {dateLabel(r.sent_at)}
          {"\n"}Updated · {dateLabel(r.updated_at)}
        </ThemedText>
        <ThemedText style={s.small}>
          Remote attachment downloads are not supplied by this status API. Local
          retained files remain in the saved submission.
        </ThemedText>
      </Section>
      <Section title="Receipt acknowledgement">
        <ThemedText style={s.label}>
          {r.acknowledgement_status === "acknowledged"
            ? "Receipt acknowledged"
            : "Awaiting explicit acknowledgement"}
        </ThemedText>
        <ThemedText selectable style={s.small}>
          By · {signoffPlainText(r.acknowledged_by ?? "Not recorded")}
          {"\n"}At · {dateLabel(r.acknowledged_at)}
          {"\n"}Identity ·{" "}
          {r.acknowledgement_identity === "recipient_link_holder"
            ? "Recipient link holder · not identity-verified"
            : "Not recorded"}
        </ThemedText>
        <ThemedText selectable>
          {signoffPlainText(
            r.acknowledgement_comment ?? "No acknowledgement comment",
          )}
        </ThemedText>
        <ThemedText style={s.small}>{receiptDisclaimer}</ThemedText>
      </Section>
      {canSendSignoff(r) ? (
        <Action
          label="Send saved sign-off…"
          disabled={sending}
          onPress={() => setConfirm(true)}
        />
      ) : (
        <Notice
          title="No resend available"
          text="Sending, sent, uncertain, acknowledged or closed records cannot be sent again. For uncertainty, check ARCHIDOC before taking any other action."
        />
      )}
      <Section title={`Conversation · ${r.messages.length}`}>
        {!r.messages.length ? (
          <ThemedText style={s.small}>No messages recorded.</ThemedText>
        ) : null}
        {r.messages.map((message) => (
          <View key={message.id} style={s.divider}>
            <ThemedText style={s.label}>
              {signoffPlainText(message.author_name)} ·{" "}
              {signoffPlainText(message.author_role)}
            </ThemedText>
            <ThemedText style={s.small}>
              {dateLabel(message.created_at)} ·{" "}
              {signoffPlainText(message.action)}
            </ThemedText>
            <ThemedText selectable>{signoffPlainText(message.text)}</ThemedText>
          </View>
        ))}
      </Section>
      <ThemedText selectable style={s.small}>
        Submission identity · {r.request_key}
      </ThemedText>
      <Sheet
        visible={confirm}
        title="Send this saved sign-off?"
        onClose={() => {
          if (!sending) setConfirm(false);
        }}
      >
        <ThemedText style={s.label}>{signoffPlainText(r.title)}</ThemedText>
        <ThemedText selectable>Recipient · {r.recipient_email}</ThemedText>
        <ThemedText style={s.small}>
          This explicitly requests email dispatch. Current status and the stored
          recipient will be checked again. No force-resend is available.
        </ThemedText>
        <Action
          disabled={sending}
          label={sending ? "Checking and sending…" : "Confirm send"}
          onPress={() => void send()}
        />
      </Sheet>
    </View>
  );
}
