const explanations: Record<string, string> = {
  PILOT_PROJECT_FORBIDDEN: "Ce projet n’est pas autorisé pour le test.",
  PILOT_WEB_ONLY:
    "La connexion mobile est refusée par la configuration du test.",
  PILOT_NOT_AVAILABLE: "La configuration du test est indisponible.",
  INVALID_INTEGRATION_CREDENTIAL:
    "La connexion serveur ARCHIDOC doit être vérifiée.",
  invalid_token: "L’autorisation a expiré ou a été révoquée.",
  invalid_grant: "L’autorisation a expiré ou a été révoquée.",
  insufficient_scope: "Les permissions accordées sont insuffisantes.",
  NETWORK_OFFLINE: "Le contrôle de connexion n’a pas reçu de réponse.",
  NETWORK_UNCERTAIN: "Le serveur n’a pas répondu à temps.",
  CANCELLED: "Le contrôle a été interrompu par un changement de connexion.",
  AUTH_NOT_AVAILABLE: "Le service d’autorisation est indisponible.",
  OAUTH_DISCOVERY_INVALID:
    "La configuration OAuth ARCHIDOC n’a pas pu être vérifiée.",
  ROOM_AUTH_UNAVAILABLE: "Le service de connexion aux pièces est indisponible.",
  SECURE_STORAGE_UNAVAILABLE:
    "Le stockage sécurisé du téléphone est indisponible.",
  IDENTITY_CHANGED: "Le compte connecté ne correspond plus à l’autorisation.",
  LOGIN_REQUIRED: "Une nouvelle connexion est nécessaire.",
};

// Never display arbitrary server bodies, credentials or URLs in diagnostics.
export function connectionCheckError(error: unknown): string {
  const code = error instanceof Error ? error.message : "";
  return Object.hasOwn(explanations, code)
    ? `${explanations[code]} (${code})`
    : "Vérification indisponible. Aucun statut d’autorisation confirmé.";
}
