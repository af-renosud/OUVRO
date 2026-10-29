import test from "node:test";
import assert from "node:assert/strict";
import { connectionCheckError } from "../archidoc-connection-error";

test("connection diagnostics identify policy, grant and network failures", () => {
  for (const code of [
    "PILOT_PROJECT_FORBIDDEN",
    "PILOT_WEB_ONLY",
    "invalid_token",
    "invalid_grant",
    "NETWORK_OFFLINE",
    "CANCELLED",
    "OAUTH_DISCOVERY_INVALID",
  ]) {
    assert.ok(connectionCheckError(new Error(code)).includes(`(${code})`));
  }
});

test("connection diagnostics never echo arbitrary error content", () => {
  for (const error of [
    new Error("opaque-sensitive-value"),
    "raw body",
    null,
    new Error("toString"),
    new Error("__proto__"),
  ]) {
    assert.equal(
      connectionCheckError(error),
      "Vérification indisponible. Aucun statut d’autorisation confirmé.",
    );
  }
});
