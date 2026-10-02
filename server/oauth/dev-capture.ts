// Isolated, single-process development fixture. Never connected to production queues.
import { Router, type Request } from "express";
import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, stat } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import {
  ARCHIDOC_DEV_ORIGIN,
  OUVRO_DEV_INTEGRATION_PROJECT,
} from "../../shared/archidoc-oauth-profile";
import { composeSnagLocation } from "../../shared/snag-location";
import { parseProjectRooms } from "../../shared/project-rooms";
import {
  configuration,
  OAuthError,
  Protocol,
  type Config,
  type Transport,
} from "./protocol";

const subject = "ouvro-dev-integration-user";
const projectName = "[TEST DEVELOPMENT ONLY] OUVRO OAuth integration";
const directory = join(process.cwd(), ".local", "dev-capture-harness");
const destination = `${ARCHIDOC_DEV_ORIGIN}/api/ouvro/snags`;
const types = ["reserve", "defaut"] as const;
type Kind = (typeof types)[number];
const references: Record<Kind, string> = {
  reserve: "RDC.01.Test room",
  defaut: "ETG.02.Test office",
};
const titles: Record<Kind, string> = {
  reserve: "[TEST DEVELOPMENT ONLY] Réserve — room localisation",
  defaut: "[TEST DEVELOPMENT ONLY] Défaut — room localisation",
};
const payloadSchema = z
  .object({
    localId: z.string().uuid(),
    projectId: z.literal(OUVRO_DEV_INTEGRATION_PROJECT),
    projectName: z.literal(projectName),
    type: z.enum(types),
    title: z.string(),
    description: z.literal(
      "Synthetic OUVRO development test. Verify exact room-reference persistence.",
    ),
    severity: z.literal("minor"),
    location: z.string(),
    media: z.tuple([]),
    capturedAt: z.string().datetime({ offset: false }),
    capturedBy: z.literal(subject),
  })
  .strict();
type Payload = z.infer<typeof payloadSchema>;
const entrySchema = z
  .object({
    payload: payloadSchema,
    destination: z.literal(destination),
    phase: z.enum(["pending", "uncertain", "failed", "success"]),
    httpStatus: z.number().int().nullable(),
    archidocSnagId: z.string().nullable(),
    error: z.string().nullable(),
    replay: z
      .enum(["not_requested", "uncertain", "failed", "verified"])
      .default("not_requested"),
    replayHttpStatus: z.number().int().nullable().default(null),
  })
  .strict();
type Entry = z.infer<typeof entrySchema>;
const stateSchema = z
  .object({ version: z.literal(1), reserve: entrySchema, defaut: entrySchema })
  .strict();
type State = z.infer<typeof stateSchema>;

function validate(value: unknown): State {
  const result = stateSchema.parse(value);
  if (result.reserve.payload.localId === result.defaut.payload.localId)
    throw Error("DUPLICATE_IDS");
  for (const kind of types) {
    const entry = result[kind],
      payload = entry.payload;
    if (
      payload.type !== kind ||
      payload.title !== titles[kind] ||
      payload.location !== references[kind] ||
      (entry.phase === "success") !== (entry.archidocSnagId !== null) ||
      (entry.replay !== "not_requested" && entry.phase !== "success")
    )
      throw Error("CORRUPT_FIXTURE");
  }
  return result;
}
function createState(): State {
  const create = (type: Kind): Entry => ({
    payload: {
      localId: randomUUID(),
      projectId: OUVRO_DEV_INTEGRATION_PROJECT,
      projectName,
      type,
      title: titles[type],
      description:
        "Synthetic OUVRO development test. Verify exact room-reference persistence.",
      severity: "minor",
      location: composeSnagLocation(
        undefined,
        {
          projectId: OUVRO_DEV_INTEGRATION_PROJECT,
          reference: references[type],
        },
        OUVRO_DEV_INTEGRATION_PROJECT,
      )!,
      media: [],
      capturedAt: new Date().toISOString(),
      capturedBy: subject,
    },
    destination,
    phase: "pending",
    httpStatus: null,
    archidocSnagId: null,
    error: null,
    replay: "not_requested",
    replayHttpStatus: null,
  });
  return validate({
    version: 1,
    reserve: create("reserve"),
    defaut: create("defaut"),
  });
}
export class DevCaptureStore {
  private queue: Promise<unknown> = Promise.resolve();
  private initialized = false;
  constructor(private path = directory) {}
  serial<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.queue.then(fn, fn);
    this.queue = result.catch(() => {});
    return result;
  }
  async load(): Promise<State | undefined> {
    const file = join(this.path, "state.json");
    let raw: string;
    try {
      raw = await readFile(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      // A directory without a complete state is a broken initialization, NOT an empty fixture.
      try {
        await stat(this.path);
        throw Error("INCOMPLETE_FIXTURE");
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
      if (this.initialized) throw Error("MISSING_FIXTURE");
      return undefined;
    }
    this.initialized = true;
    return validate(JSON.parse(raw));
  }
  async save(state: State): Promise<void> {
    validate(state);
    try {
      await mkdir(this.path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    const tmp = join(this.path, `.${randomUUID()}.tmp`);
    const handle = await open(tmp, "wx", 0o600);
    try {
      await handle.writeFile(JSON.stringify(state));
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(tmp, join(this.path, "state.json"));
    const dir = await open(this.path, "r");
    try {
      await dir.sync();
    } finally {
      await dir.close();
    }
    this.initialized = true;
  }
}
const store = new DevCaptureStore();
const safeError = (error: unknown) =>
  error instanceof OAuthError
    ? error
    : new OAuthError(503, "DEV_CAPTURE_UNAVAILABLE");
function publicState(state?: State) {
  return {
    destination,
    readback: "pending" as const,
    captures: state
      ? types.map((kind) => {
          const e = state[kind];
          return {
            localId: e.payload.localId,
            type: kind,
            location: e.payload.location,
            capturedAt: e.payload.capturedAt,
            httpStatus: e.httpStatus,
            archidocSnagId: e.archidocSnagId,
            phase: e.phase,
            error: e.error,
            replay: e.replay,
            replayHttpStatus: e.replayHttpStatus,
          };
        })
      : [],
  };
}
export function createDevCaptureRouter(
  options: {
    config?: () => Config | undefined;
    transport?: Transport;
    store?: DevCaptureStore;
    environment?: () => NodeJS.ProcessEnv;
  } = {},
) {
  const router = Router(),
    persistence = options.store || store;
  const transport = options.transport || fetch;
  const handler =
    (action: "status" | "submit" | "retry" | "replay") =>
    async (req: Request, res: import("express").Response) => {
      res.set({ "Cache-Control": "no-store", Pragma: "no-cache" });
      try {
        const env = (options.environment || (() => process.env))();
        const config = (options.config || configuration)();
        if (
          env.NODE_ENV !== "development" ||
          env.ARCHIDOC_OAUTH_DEV_ENABLED !== "true" ||
          config?.profile !== "development" ||
          !config.integrationKey ||
          config.secret === config.integrationKey
        )
          throw new OAuthError(503, "DEV_CAPTURE_DISABLED");
        if (req.query && Object.keys(req.query).length)
          throw new OAuthError(400, "INVALID_REQUEST");
        if (
          req.headers.cookie ||
          !req.headers.authorization ||
          req.rawHeaders.filter(
            (v, i) => i % 2 === 0 && v.toLowerCase() === "authorization",
          ).length !== 1 ||
          !/^Bearer [A-Za-z0-9._~+/-]+=*$/.test(req.headers.authorization) ||
          req.headers.authorization.length > 8200
        )
          throw new OAuthError(401, "NATIVE_AUTH_REQUIRED");
        const protocol = new Protocol(config, options.transport);
        const identity = await protocol.identity(
          req.headers.authorization.slice(7),
          OUVRO_DEV_INTEGRATION_PROJECT,
          "ouvro-expo-go",
        );
        // Room-read OAuth verifies operator identity, never upstream write permission.
        if (identity.subject !== subject)
          throw new OAuthError(403, "FIXTURE_SUBJECT_REQUIRED");
        if (action !== "status") {
          let rooms;
          try {
            rooms = parseProjectRooms(
              await protocol.request(
                `/api/ouvro/projects/${encodeURIComponent(OUVRO_DEV_INTEGRATION_PROJECT)}/rooms`,
                undefined,
                req.headers.authorization.slice(7),
              ),
              OUVRO_DEV_INTEGRATION_PROJECT,
            );
          } catch {
            throw new OAuthError(503, "FIXTURE_ROOMS_UNAVAILABLE");
          }
          if (
            types.some(
              (type) =>
                !rooms.some((room) => room.reference === references[type]),
            )
          )
            throw new OAuthError(409, "FIXTURE_ROOMS_MISMATCH");
        }
        if (
          action !== "status" &&
          (!req.is("application/json") || JSON.stringify(req.body) !== "{}")
        )
          throw new OAuthError(400, "INVALID_REQUEST");
        const kind = req.params.kind as Kind;
        if (action !== "status" && !types.includes(kind))
          throw new OAuthError(400, "INVALID_FIXTURE_TYPE");
        return await persistence.serial(async () => {
          let state = await persistence.load();
          if (action === "status") return res.json(publicState(state));
          if (!state) {
            if (action !== "submit")
              throw new OAuthError(409, "FIXTURE_NOT_INITIALIZED");
            state = createState();
            // Both stable IDs, original payloads and pinned destination are durable before ANY send.
            await persistence.save(state);
          }
          const entry = state[kind];
          if (
            (action === "submit" && entry.phase !== "pending") ||
            (action === "retry" && entry.phase !== "uncertain") ||
            (action === "replay" &&
              (entry.phase !== "success" || entry.replay !== "not_requested"))
          )
            throw new OAuthError(409, "ACTION_NOT_ALLOWED");
          const replay = action === "replay";
          if (replay) entry.replay = "uncertain";
          else entry.phase = "uncertain";
          entry.error = null;
          await persistence.save(state);
          // No fallback, no redirect, no automatic retry; ambiguous failures retain IDs and payloads.
          let response: Response;
          try {
            response = await transport(entry.destination, {
              method: "POST",
              redirect: "error",
              signal: AbortSignal.timeout(12000),
              headers: {
                Authorization: `Bearer ${config.integrationKey}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify(entry.payload),
            });
          } catch {
            entry.error = "NETWORK_UNCERTAIN";
            await persistence.save(state);
            return res.json(publicState(state));
          }
          if (replay) entry.replayHttpStatus = response.status;
          else entry.httpStatus = response.status;
          let data: unknown;
          try {
            if (
              !response.headers
                .get("content-type")
                ?.toLowerCase()
                .includes("application/json")
            )
              throw Error();
            const text = await response.text();
            if (text.length > 65536) throw Error();
            data = JSON.parse(text);
          } catch {
            entry.error = "INVALID_UPSTREAM_JSON";
            if (replay) entry.replay = "uncertain";
            else entry.phase = "uncertain";
            await persistence.save(state);
            return res.json(publicState(state));
          }
          const body = data as Record<string, unknown>;
          if (
            (replay
              ? response.status === 200
              : response.status === 201 ||
                (action === "retry" && response.status === 200)) &&
            body &&
            typeof body === "object" &&
            !Array.isArray(body) &&
            (typeof body.archidocSnagId === "string" ||
              (typeof body.archidocSnagId === "number" &&
                Number.isSafeInteger(body.archidocSnagId) &&
                body.archidocSnagId > 0)) &&
            /^[A-Za-z0-9_-]{1,120}$/.test(String(body.archidocSnagId)) &&
            (!replay ||
              (body.duplicate === true &&
                String(body.archidocSnagId) === entry.archidocSnagId)) &&
            (response.status !== 200 || body.duplicate === true)
          ) {
            if (replay) entry.replay = "verified";
            else {
              entry.phase = "success";
              entry.archidocSnagId = String(body.archidocSnagId);
            }
          } else {
            entry.error =
              !response.ok &&
              typeof body?.error === "string" &&
              /^[A-Z_]{1,60}$/.test(body.error)
                ? body.error
                : "UPSTREAM_RESPONSE_UNEXPECTED";
            const uncertain =
              (response.ok || response.status >= 500) &&
              entry.error !== "FEATURE_DISABLED";
            if (replay) entry.replay = uncertain ? "uncertain" : "failed";
            else entry.phase = uncertain ? "uncertain" : "failed";
          }
          await persistence.save(state);
          return res.json(publicState(state));
        });
      } catch (error) {
        const safe = safeError(error);
        return res.status(safe.status).json({ error: safe.code });
      }
    };
  router.get("/dev-captures", handler("status"));
  router.post("/dev-captures/:kind/submit", handler("submit"));
  router.post("/dev-captures/:kind/retry", handler("retry"));
  router.post("/dev-captures/:kind/replay", handler("replay"));
  return router;
}
export const devCaptureRouter = createDevCaptureRouter();
