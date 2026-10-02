// Kept as an import-compatible entry point. All rooms requests use delegated OAuth;
// there is no shared-key/session-cookie compatibility fallback.
export { oauthRouter as projectRoomsRouter } from "../oauth/router";
