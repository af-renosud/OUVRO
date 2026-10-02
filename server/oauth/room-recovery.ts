import { randomUUID } from "node:crypto";
import { OAuthError } from "./protocol";

export interface RoomEvent {
  requestId: string;
  timestamp: string;
  event: "room_initial_read" | "room_token_refresh" | "room_repeat_read";
  outcome: "started" | "succeeded" | "failed";
  httpStatus?: number;
  category?: "invalid_token" | "request_failed";
}
export type RoomLogger = (event: RoomEvent) => void;
type Action<T> = (onResponse: (status: number) => void) => Promise<T>;

/** Only the room endpoint's invalid_token permits recovery, never introspection. */
export async function readPilotRooms<T>({
  read,
  recover,
  logger = (event) => console.info("oauth_room_read", event),
}: {
  read: Action<T>;
  recover?: Action<void>;
  logger?: RoomLogger;
}): Promise<T> {
  const requestId = randomUUID();
  async function stage<R>(event: RoomEvent["event"], action: Action<R>) {
    let httpStatus: number | undefined;
    const emit = (outcome: RoomEvent["outcome"], error?: unknown) => {
      try {
        logger({
          requestId,
          timestamp: new Date().toISOString(),
          event,
          outcome,
          ...(httpStatus === undefined ? {} : { httpStatus }),
          ...(outcome === "failed"
            ? {
                category:
                  error instanceof OAuthError && error.code === "invalid_token"
                    ? ("invalid_token" as const)
                    : ("request_failed" as const),
              }
            : {}),
        });
      } catch {
        // Diagnostic sinks cannot alter authorization or trigger a retry.
      }
    };
    emit("started");
    try {
      const result = await action((status) => {
        httpStatus = status;
      });
      emit("succeeded");
      return result;
    } catch (error) {
      emit("failed", error);
      throw error;
    }
  }
  try {
    return await stage("room_initial_read", read);
  } catch (error) {
    if (
      !recover ||
      !(error instanceof OAuthError) ||
      error.code !== "invalid_token"
    )
      throw error;
    await stage("room_token_refresh", recover);
    // Deliberately outside the initial catch: no recovery of a failed repeat.
    return await stage("room_repeat_read", read);
  }
}
