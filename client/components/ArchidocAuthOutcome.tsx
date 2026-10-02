import React, { useState } from "react";
import { Platform, Pressable, View } from "react-native";
import { ThemedText } from "./ThemedText";
import { consumeAuthOutcome } from "../lib/auth-access-policy";

export function ArchidocAuthOutcome() {
  const [message, setMessage] = useState(() => {
    if (Platform.OS !== "web" || typeof window === "undefined") return "";
    const { outcome, cleanUrl } = consumeAuthOutcome(window.location.href);
    window.history.replaceState(window.history.state, "", cleanUrl);
    return outcome === "connected"
      ? "ARCHIDOC : autorisation reçue. L’accès au projet sera vérifié avant de charger les pièces."
      : outcome === "denied"
        ? "ARCHIDOC : autorisation refusée. Vos captures sont conservées."
        : outcome === "failed"
          ? "La connexion ARCHIDOC n’a pas pu être terminée. Démarrez manuellement une nouvelle connexion depuis le projet. Vos captures sont conservées."
          : "";
  });
  if (!message) return null;
  return (
    <View
      accessibilityRole="alert"
      style={{
        position: "absolute",
        top: 48,
        left: 12,
        right: 12,
        padding: 16,
        backgroundColor: "#e6f2f4",
        zIndex: 100,
      }}
    >
      <ThemedText style={{ color: "#14343b" }}>{message}</ThemedText>
      <Pressable onPress={() => setMessage("")}>
        <ThemedText style={{ color: "#14343b", marginTop: 8 }}>
          Fermer
        </ThemedText>
      </Pressable>
    </View>
  );
}
