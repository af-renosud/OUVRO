import { createHash } from "node:crypto";
import { OAuthError } from "./protocol";

export type PilotPolicy =
  | { enabled: false }
  | {
      enabled: true;
      subject: string;
      projectId: string;
      fingerprint: string;
    };

/** Server-only configuration, never inferred from browser input or an email. */
export function readPilotPolicy(
  env: NodeJS.ProcessEnv = process.env,
): PilotPolicy {
  const subject = env.ARCHIDOC_OAUTH_PILOT_SUBJECT;
  const projectId = env.ARCHIDOC_OAUTH_PILOT_PROJECT_ID;
  const valid = (value: string | undefined): value is string =>
    !!value &&
    value.length <= 200 &&
    value.trim() === value &&
    !/[\x00-\x1f\x7f]/.test(value);
  if (
    env.ARCHIDOC_OAUTH_PILOT_ENABLED !== "true" ||
    !valid(subject) ||
    !valid(projectId)
  )
    return { enabled: false };
  return {
    enabled: true,
    subject,
    projectId,
    fingerprint: createHash("sha256")
      .update(JSON.stringify(["ouvro-production-pilot-v1", subject, projectId]))
      .digest("hex"),
  };
}

export function requirePilotProject(
  policy: PilotPolicy | undefined,
  projectId: string,
): void {
  if (!policy?.enabled) throw new OAuthError(503, "PILOT_NOT_AVAILABLE");
  if (policy.projectId !== projectId)
    throw new OAuthError(403, "PILOT_PROJECT_FORBIDDEN");
}
