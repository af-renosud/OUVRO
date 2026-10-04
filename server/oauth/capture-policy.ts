import { z } from "zod";

export const CAPTURE_SCOPE =
  "ouvro:rooms:read ouvro:projects:read ouvro:captures:write";
export const ROOM_SCOPE = "ouvro:rooms:read";

/** A release-wide ID, not a per-session limit: reconnecting cannot create a second test. */
export function captureTestId(value: unknown): string | undefined {
  return typeof value === "string" &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
      value,
    )
    ? value
    : undefined;
}

export function sameScopes(actual: unknown, expected: string): boolean {
  if (typeof actual !== "string") return false;
  const values = actual.split(" ");
  return (
    new Set(values).size === values.length &&
    values.length === expected.split(" ").length &&
    expected.split(" ").every((scope) => values.includes(scope))
  );
}

/** Separate, opt-in release switch. Never activated by installing code. */
export function capturePilotEnabled(env = process.env): boolean {
  return (
    env.NODE_ENV === "production" &&
    env.ARCHIDOC_OAUTH_PILOT_ENABLED === "true" &&
    env.ARCHIDOC_CAPTURE_PILOT_ENABLED === "true"
  );
}

export const photoSchema = z
  .object({
    localId: z.string().uuid(),
    fileName: z
      .string()
      .min(1)
      .max(200)
      .regex(/^[^/\\\x00-\x1f\x7f]+$/),
    contentType: z.enum(["image/jpeg", "image/png", "image/webp"]),
    size: z
      .number()
      .int()
      .positive()
      .max(12 * 1024 * 1024),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();

export const captureSchema = z
  .object({
    localId: z.string().uuid(),
    type: z.enum(["defaut", "reserve"]),
    title: z
      .string()
      .min(1)
      .max(500)
      .refine((value) => !!value.trim()),
    description: z.string().max(10000).optional(),
    severity: z.enum(["minor", "major", "critical"]).optional(),
    contractorName: z.string().max(500).optional(),
    location: z.string().max(500).optional(),
    capturedAt: z.string().datetime({ offset: true }),
  })
  .strict();

export interface CaptureUpload {
  projectId: string;
  subject: string;
  photo: z.infer<typeof photoSchema>;
  ticket: string;
  uploadURL: string;
  expiresAt: string;
  headers: Record<string, string>;
  submitted?: z.infer<typeof captureSchema>;
}
