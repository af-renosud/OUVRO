import { z } from "zod";

export const signoffProjectId = z.string().regex(/^[A-Za-z0-9_-]{1,255}$/);
export const requestKey = z.string().regex(/^[A-Za-z0-9_-]{8,100}$/);
export const MAX_SIGNOFF_FILE = 15 * 1024 * 1024;
export const signoffMime = z.enum([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
]);
export const attachmentSchema = z
  .object({
    type: z.string().min(1).max(100),
    name: z.string().min(1).max(500),
    url: z.string().min(1).max(4000),
    objectPath: z.string().min(1).max(2000),
    mimeType: signoffMime,
    size: z.number().int().positive().max(MAX_SIGNOFF_FILE),
  })
  .strict();
export const signoffPayloadSchema = z
  .object({
    request_key: requestKey,
    contractor_id: signoffProjectId,
    contractor_contact_id: z.number().int().positive().nullable(),
    recipient_email: z.string().email().max(320),
    direction: z.enum(["architect_to_contractor", "contractor_to_architect"]),
    title: z
      .string()
      .min(1)
      .max(500)
      .refine((v) => !!v.trim()),
    description: z
      .string()
      .min(1)
      .max(30000)
      .refine((v) => !!v.trim()),
    ff_item_id: z.number().int().positive().nullable(),
    is_authorized: z.boolean(),
    attachments: z.array(attachmentSchema).max(5),
    send_now: z.boolean(),
  })
  .strict();
export const authorSchema = z
  .object({
    id: z.string().min(1).max(255),
    name: z
      .string()
      .min(1)
      .max(255)
      .refine((v) => !!v.trim()),
  })
  .strict();
export type SignoffPayload = z.infer<typeof signoffPayloadSchema>;
export type SignoffAttachment = z.infer<typeof attachmentSchema>;
export type SignoffRecipient = {
  id: string;
  name: string;
  email: string | null;
  contacts: {
    id: number;
    name: string;
    email: string | null;
    is_primary: boolean;
  }[];
};
export const signoffRecordSchema = z.object({
  id: z.number().int().positive(),
  project_id: signoffProjectId,
  request_key: requestKey,
  tracking_code: z.string(),
  title: z.string(),
  description_html: z.string(),
  direction: z.enum(["architect_to_contractor", "contractor_to_architect"]),
  contractor_id: z.string(),
  contractor_name: z.string().nullable(),
  recipient_email: z.string(),
  ff_item_id: z.number().nullable(),
  is_authorized: z.boolean(),
  attachment_count: z.number().int().nonnegative(),
  status: z.enum(["open", "in_discussion", "resolved", "closed"]),
  delivery_status: z.enum(["pending", "sending", "sent", "uncertain"]),
  sent_at: z.string().nullable(),
  created_at: z.string().nullable(),
  updated_at: z.string().nullable(),
  acknowledgement_status: z.enum(["awaiting_acknowledgement", "acknowledged"]),
  acknowledged_at: z.string().nullable(),
  acknowledged_by: z.string().nullable(),
  acknowledgement_comment: z.string().nullable(),
  acknowledgement_identity: z.literal("recipient_link_holder").nullable(),
  needs_review: z.boolean(),
  messages: z.array(
    z.object({
      id: z.union([z.string(), z.number()]),
      author_role: z.string(),
      author_name: z.string(),
      action: z.string(),
      text: z.string(),
      created_at: z.string(),
    }),
  ),
});
export type SignoffRecord = z.infer<typeof signoffRecordSchema>;
export type SignoffList = {
  signoffs: { id: number; request_key: string }[];
  next_before_id: number | null;
};
export function signoffStatus(record: SignoffRecord): string {
  if (record.delivery_status === "uncertain" || record.needs_review)
    return "Delivery uncertain — check in ARCHIDOC; do not resend";
  if (record.acknowledgement_status === "acknowledged")
    return "Receipt acknowledged";
  return {
    pending: "Saved — not sent",
    sending: "Sending — awaiting confirmation",
    sent: "Sent — awaiting receipt acknowledgement",
    uncertain: "Delivery uncertain — check in ARCHIDOC; do not resend",
  }[record.delivery_status];
}
export function canSendSignoff(record: SignoffRecord) {
  return (
    record.delivery_status === "pending" &&
    !record.needs_review &&
    record.acknowledgement_status !== "acknowledged" &&
    !["resolved", "closed"].includes(record.status)
  );
}
// Display as inert native text, never execute upstream markup in a WebView.
export function signoffPlainText(html: string) {
  return html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>|<\/(?:p|div|li)>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(
      /&(?:amp|lt|gt|quot|apos|#39|nbsp);/g,
      (value) =>
        ({
          "&amp;": "&",
          "&lt;": "<",
          "&gt;": ">",
          "&quot;": '"',
          "&apos;": "'",
          "&#39;": "'",
          "&nbsp;": " ",
        })[value] ?? value,
    );
}
