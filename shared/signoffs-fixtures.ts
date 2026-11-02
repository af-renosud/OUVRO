// Test fixtures only: no real addresses, projects or credentials.
import type { SignoffPayload, SignoffRecord } from "./signoffs";
export function payloadFixture(): SignoffPayload {
  return {
    request_key: "request_123",
    contractor_id: "company",
    contractor_contact_id: null,
    recipient_email: "company@example.test",
    direction: "architect_to_contractor",
    title: "Test instruction",
    description: "Move the opening 10 cm.",
    ff_item_id: null,
    is_authorized: false,
    attachments: [],
    send_now: true,
  };
}
export function signoffFixture(): SignoffRecord {
  return {
    id: 12,
    project_id: "p",
    request_key: "request_123",
    tracking_code: "TEST-12",
    title: "Test instruction",
    description_html: "<p>Move the opening 10 cm.</p>",
    direction: "architect_to_contractor",
    contractor_id: "company",
    contractor_name: "Contractor",
    recipient_email: "company@example.test",
    ff_item_id: null,
    is_authorized: false,
    attachment_count: 0,
    status: "open",
    delivery_status: "pending",
    sent_at: null,
    created_at: "2026-11-03T12:00:00Z",
    updated_at: "2026-11-03T12:00:00Z",
    acknowledgement_status: "awaiting_acknowledgement",
    acknowledged_at: null,
    acknowledged_by: null,
    acknowledgement_comment: null,
    acknowledgement_identity: null,
    needs_review: false,
    messages: [],
  };
}
