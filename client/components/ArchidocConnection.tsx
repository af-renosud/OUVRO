import React, { useEffect, useState } from "react";
import { AppState, Linking, Platform, Pressable, View } from "react-native";
import { ThemedText } from "./ThemedText";
import {
  authStatus,
  connectWeb,
  nativeOAuth,
  onRoomAccessLoss,
} from "../lib/archidoc-auth";
import type { Status } from "../lib/archidoc-oauth-protocol";
import { connectionCheckError } from "../lib/archidoc-connection-error";

export function ArchidocConnection({
  projectId,
  onConnected,
  writeConsent = false,
}: {
  projectId: string;
  onConnected: (status?: Status) => void;
  writeConsent?: boolean;
}) {
  const [status, setStatus] = useState<Status>();
  const [device, setDevice] = useState<{ user_code: string; url: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let mounted = true;
    const check = () =>
      authStatus(projectId)
        .then((s) => {
          if (mounted) {
            setStatus(s);
            setError("");
            if (s.connected) onConnected(s);
          }
        })
        .catch((e) => {
          if (mounted) setError(connectionCheckError(e));
        });
    void check();
    const stop = onRoomAccessLoss((p, connectionPreserved) => {
      if (!p || p === projectId) {
        if (!connectionPreserved)
          setStatus((s) => (s ? { ...s, connected: false } : s));
        setDevice(undefined);
        setBusy(false);
      }
    });
    const foreground = AppState.addEventListener("change", (s) => {
      if (s === "active") void check();
    });
    return () => {
      mounted = false;
      stop();
      foreground.remove();
      if (Platform.OS !== "web") nativeOAuth.cancel();
    };
  }, [projectId, onConnected]);
  useEffect(() => {
    if (!device) return;
    let mounted = true;
    const timer = setInterval(() => {
      void nativeOAuth
        .poll(AppState.currentState === "active")
        .then(async (grant) => {
          if (grant && mounted) {
            const current = await authStatus(projectId);
            if (mounted) {
              setDevice(undefined);
              setBusy(false);
              setStatus(current);
              if (current.connected) onConnected(current);
            }
          }
        })
        .catch((e) => {
          if (mounted) {
            setError(
              e instanceof Error && e.message === "DEVICE_EXCHANGE_UNCERTAIN"
                ? "Réponse d’autorisation incertaine. Aucun nouvel essai automatique. Une nouvelle autorisation sera nécessaire."
                : e instanceof Error
                  ? e.message
                  : "Connexion échouée",
            );
            setDevice(undefined);
            setBusy(false);
          }
        });
    }, 1000);
    return () => {
      mounted = false;
      clearInterval(timer);
    };
  }, [device, projectId, onConnected]);
  const connect = async () => {
    setBusy(true);
    setError("");
    try {
      if (Platform.OS === "web") await connectWeb(projectId, writeConsent);
      else {
        const next = await nativeOAuth.begin(projectId, writeConsent);
        // Never put the private device code in React state or browser URLs.
        setDevice({ user_code: next.user_code, url: next.url });
        await Linking.openURL(next.url);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Connexion échouée");
      setBusy(false);
    }
  };
  // Delegated write consent only exists when the server enables it; otherwise
  // captures go through the integration key and this block would only confuse.
  if (writeConsent && !status?.normalConsentEnabled) return null;
  return (
    <View style={{ gap: 8, marginVertical: 8 }}>
      <ThemedText>
        {!status
          ? "Statut ARCHIDOC non vérifié."
          : writeConsent
            ? !status?.normalConsentEnabled
              ? "Autorisation normale non activée. Les captures restent en pause."
              : status.writeConnected
                ? status.normalWritesEnabled
                  ? "ARCHIDOC autorisé — pièces et envoi pour ce projet"
                  : "Consentement enregistré. Envoi désactivé : aucune capture ne sera envoyée."
                : "Autorisez explicitement l’envoi des réserves et défauts de ce projet."
            : status?.enabled
              ? status.connected
                ? "ARCHIDOC connecté pour ce projet"
                : "Autorisez les pièces de ce projet dans ARCHIDOC"
              : "En attente de l’activation ARCHIDOC"}
      </ThemedText>
      {error ? <ThemedText>{error}</ThemedText> : null}
      {device ? (
        <>
          <ThemedText>Code : {device.user_code}</ThemedText>
          <ThemedText>
            Vérifiez le compte et le projet. N’approuvez jamais un code non
            sollicité. Revenez ici après validation.
          </ThemedText>
          <Pressable
            onPress={() => {
              void Linking.openURL(device.url).catch(() =>
                setError("Impossible d’ouvrir ARCHIDOC"),
              );
            }}
          >
            <ThemedText>Ouvrir ARCHIDOC</ThemedText>
          </Pressable>
          <Pressable
            onPress={() => {
              nativeOAuth.cancel();
              setDevice(undefined);
              setBusy(false);
            }}
          >
            <ThemedText>Annuler la connexion</ThemedText>
          </Pressable>
        </>
      ) : (writeConsent ? status?.writeConnected : status?.connected) ? null : (
        <Pressable
          disabled={
            !status?.enabled ||
            busy ||
            (writeConsent && !status?.normalConsentEnabled)
          }
          onPress={connect}
          style={{
            opacity:
              status?.enabled &&
              !busy &&
              (!writeConsent || status.normalConsentEnabled)
                ? 1
                : 0.45,
          }}
        >
          <ThemedText>
            {writeConsent
              ? "Autoriser l’envoi — ce projet"
              : "Connecter ARCHIDOC — ce projet"}
          </ThemedText>
        </Pressable>
      )}
      {!device ? (
        <Pressable
          onPress={() => {
            void authStatus(projectId)
              .then((s) => {
                setStatus(s);
                setError("");
                if (s.connected) onConnected(s);
              })
              .catch((e) => setError(connectionCheckError(e)));
          }}
        >
          <ThemedText>Vérifier la connexion</ThemedText>
        </Pressable>
      ) : null}
    </View>
  );
}
