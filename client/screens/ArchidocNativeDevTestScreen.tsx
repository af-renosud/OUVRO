import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  AppState,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import * as Clipboard from "expo-clipboard";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ThemedText } from "@/components/ThemedText";
import { BackgroundView } from "@/components/BackgroundView";
import {
  authStatus,
  clearRoomAccess,
  logoutArchidoc,
  nativeOAuth,
  onRoomAccessLoss,
  roomAccessEpoch,
} from "@/lib/archidoc-auth";
import {
  devCaptureRequest,
  fetchProjectRooms,
  ProjectRoomsApiError,
  type DevCaptureReport,
} from "@/lib/archidoc-api";
import { OAuthError, type Status } from "@/lib/archidoc-oauth-protocol";
import type { ProjectRoom } from "@/lib/archidoc-types";
import { isUserGrantDenial } from "@/lib/auth-access-policy";
import {
  nativeDevTestEnabled,
  OUVRO_DEV_INTEGRATION_PROJECT,
} from "../../shared/archidoc-oauth-profile";

const project = OUVRO_DEV_INTEGRATION_PROJECT;
const fixtureSubject = "ouvro-dev-integration-user";
const fixtureRefs = {
  reserve: "RDC.01.Test room",
  defaut: "ETG.02.Test office",
} as const;
const enabled = nativeDevTestEnabled(
  process.env.NODE_ENV,
  process.env.EXPO_PUBLIC_ARCHIDOC_OAUTH_DEV_ENABLED,
  Platform.OS,
);

// Never render raw server messages: only protocol codes and HTTP status (not credentials).
function describe(error: unknown): string {
  if (error instanceof OAuthError || error instanceof ProjectRoomsApiError) {
    const code = error instanceof OAuthError ? error.code : error.code;
    const safeCode =
      code && /^[a-zA-Z0-9_-]{1,80}$/.test(code) ? code : "UNKNOWN_ERROR";
    return `${safeCode}${error.status ? ` (HTTP ${error.status})` : ""}`;
  }
  return error instanceof TypeError ? "NETWORK_ERROR" : "UNEXPECTED_ERROR";
}

export default function ArchidocNativeDevTestScreen() {
  const insets = useSafeAreaInsets();
  const [status, setStatus] = useState<Status>();
  const [rooms, setRooms] = useState<ProjectRoom[]>();
  const [device, setDevice] = useState<{ userCode: string; url: string }>();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<DevCaptureReport>();
  const mounted = useRef(true);
  const serial = useRef(false);
  const generation = useRef(0);

  const fail = useCallback((e: unknown) => {
    if (!mounted.current) return;
    setError(describe(e));
    setMessage("");
    setRooms(undefined);
    if (
      e instanceof OAuthError &&
      e.code !== "CANCELLED" &&
      e.code !== "NETWORK_OFFLINE"
    ) {
      clearRoomAccess(project);
      setStatus(undefined);
    }
    if (
      e instanceof ProjectRoomsApiError &&
      [401, 403, 404].includes(e.status)
    ) {
      clearRoomAccess(project);
      setStatus(undefined);
      if (isUserGrantDenial(e.status, e.code))
        void nativeOAuth.forget(project).catch((err) => {
          if (mounted.current)
            setError(`${describe(e)}; forget: ${describe(err)}`);
        });
    }
  }, []);

  const checkStatus = useCallback(async () => {
    const current = generation.current;
    try {
      const next = await authStatus(project);
      if (!mounted.current || current !== generation.current) return;
      setStatus(next);
      if (!next.connected) setRooms(undefined);
      setError("");
      setMessage(
        next.connected
          ? "Connexion vérifiée."
          : next.enabled
            ? "Aucune connexion active pour ce projet."
            : "Authentification ARCHIDOC désactivée.",
      );
    } catch (e) {
      if (mounted.current && current === generation.current) {
        clearRoomAccess(project);
        setStatus(undefined);
        fail(e);
      }
    }
  }, [fail]);

  const poll = useCallback(async () => {
    if (serial.current || AppState.currentState !== "active") return;
    serial.current = true;
    const current = generation.current;
    try {
      const grant = await nativeOAuth.poll(true);
      if (mounted.current && current === generation.current && grant) {
        setDevice(undefined);
        await checkStatus();
      }
    } catch (e) {
      if (
        mounted.current &&
        current === generation.current &&
        !(e instanceof OAuthError && e.code === "CANCELLED")
      ) {
        setDevice(undefined);
        clearRoomAccess(project);
        setStatus(undefined);
        fail(e);
      }
    } finally {
      serial.current = false;
    }
  }, [checkStatus, fail]);

  useEffect(() => {
    mounted.current = true;
    const current = generation.current;
    if (enabled)
      void authStatus(project)
        .then((next) => {
          if (!mounted.current || current !== generation.current) return;
          setStatus(next);
          if (!next.connected) setRooms(undefined);
        })
        .catch((e) => {
          if (mounted.current && current === generation.current) fail(e);
        });
    const stop = onRoomAccessLoss((p, preserved) => {
      if (!p || p === project) {
        setRooms(undefined);
        if (!preserved) setStatus(undefined);
      }
    });
    return () => {
      mounted.current = false;
      generation.current++;
      nativeOAuth.cancel();
      stop();
    };
  }, [fail]);

  useEffect(() => {
    if (!device) return;
    const timer = setInterval(() => {
      void poll();
    }, 1000);
    const foreground = AppState.addEventListener("change", (state) => {
      if (state === "active") void poll();
    });
    return () => {
      clearInterval(timer);
      foreground.remove();
    };
  }, [device, poll]);

  const start = async () => {
    if (busy || device) return;
    setBusy(true);
    setError("");
    setMessage("");
    setRooms(undefined);
    const current = ++generation.current;
    try {
      const next = await nativeOAuth.begin(project);
      if (!mounted.current || current !== generation.current) return;
      // Only the public user code and validated URL enter UI state.
      setDevice({ userCode: next.user_code, url: next.url });
      try {
        await Linking.openURL(next.url);
      } catch {
        if (mounted.current)
          setError(
            "BROWSER_OPEN_FAILED — utilisez « Ouvrir la vérification ».",
          );
      }
    } catch (e) {
      if (mounted.current && current === generation.current) {
        clearRoomAccess(project);
        setStatus(undefined);
        fail(e);
      }
    } finally {
      if (mounted.current && current === generation.current) setBusy(false);
    }
  };

  const cancel = () => {
    generation.current++;
    nativeOAuth.cancel();
    setDevice(undefined);
    setBusy(false);
    setMessage("Autorisation annulée.");
    setError("");
  };

  const readRooms = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    setRooms(undefined);
    const current = generation.current;
    try {
      const next = await authStatus(project);
      if (!next.enabled || !next.connected)
        throw new OAuthError(
          next.enabled ? "LOGIN_REQUIRED" : "ROOM_AUTH_UNAVAILABLE",
        );
      const accessEpoch = roomAccessEpoch(project);
      const actual = await fetchProjectRooms(project);
      if (!mounted.current || current !== generation.current) return;
      if (accessEpoch !== roomAccessEpoch(project))
        throw new OAuthError("CANCELLED");
      setStatus(next);
      setRooms(actual);
      setMessage(`${actual.length} pièce(s) lue(s) depuis ARCHIDOC.`);
      if (
        next.subject === fixtureSubject &&
        Object.values(fixtureRefs).every((reference) =>
          actual.some((room) => room.reference === reference),
        )
      ) {
        setReport(await devCaptureRequest(project, "status"));
      } else setReport(undefined);
    } catch (e) {
      if (mounted.current && current === generation.current) fail(e);
    } finally {
      if (mounted.current && current === generation.current) setBusy(false);
    }
  };

  const logout = async () => {
    cancel();
    setBusy(true);
    setRooms(undefined);
    setStatus(undefined);
    setError("");
    const current = generation.current;
    try {
      const confirmed = await logoutArchidoc();
      if (mounted.current && current === generation.current)
        setMessage(
          confirmed
            ? "Déconnexion et révocation confirmées."
            : "Identifiants locaux effacés ; révocation distante non confirmée.",
        );
    } catch (e) {
      if (mounted.current && current === generation.current) fail(e);
    } finally {
      if (mounted.current && current === generation.current) setBusy(false);
    }
  };

  const fixtureReady =
    status?.connected &&
    status.subject === fixtureSubject &&
    rooms !== undefined &&
    Object.values(fixtureRefs).every((reference) =>
      rooms.some((room) => room.reference === reference),
    );
  const perform = async (
    type: "reserve" | "defaut",
    action: "submit" | "retry" | "replay",
  ) => {
    if (!fixtureReady || busy) return;
    setBusy(true);
    setError("");
    try {
      // The server also checks operator identity and re-reads the real fixture rooms.
      const result = await devCaptureRequest(project, action, type);
      if (mounted.current) {
        setReport(result);
        setMessage(
          `${type} : ${result.captures.find((c) => c.type === type)?.phase ?? "unknown"}.`,
        );
      }
    } catch (e) {
      if (mounted.current) {
        setError(describe(e));
        // A client timeout may follow a committed write. Read server state; never make another ID.
        try {
          setReport(await devCaptureRequest(project, "status"));
        } catch {
          /* original error remains visible */
        }
      }
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  const confirm = (
    type: "reserve" | "defaut",
    action: "submit" | "retry" | "replay",
  ) => {
    Alert.alert(
      "ARCHIDOC développement uniquement",
      `${action} ${type} — ${fixtureRefs[type]} ? Aucune file de production.`,
      [
        { text: "Annuler", style: "cancel" },
        {
          text: "Confirmer",
          onPress: () => {
            void perform(type, action);
          },
        },
      ],
    );
  };
  const sanitizedReport = report
    ? [
        `Development destination: ${report.destination}`,
        ...report.captures.map(
          (c) =>
            `${c.type}: localId=${c.localId}; location=${c.location}; HTTP=${c.httpStatus ?? "pending"}; archidocSnagId=${c.archidocSnagId ?? "pending"}; phase=${c.phase}; error=${c.error ?? "none"}; replay=${c.replay} (HTTP ${c.replayHttpStatus ?? "pending"}); readback location=pending; readback inPvReception=pending`,
        ),
        "Persisted Localisation readback pending — ask ARCHIDOC agent to verify using its development session.",
      ].join("\n")
    : "";

  if (!enabled) return null;
  const action = (label: string, onPress: () => void, disabled = false) => (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={[styles.button, disabled && styles.disabled]}
    >
      <ThemedText style={styles.buttonText}>{label}</ThemedText>
    </Pressable>
  );
  return (
    <BackgroundView style={styles.container}>
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingBottom: insets.bottom + 30 },
        ]}
      >
        <ThemedText style={styles.title}>ARCHIDOC development test</ThemedText>
        <ThemedText>
          Projet synthétique : {project} · captures de développement uniquement.
        </ThemedText>
        <ThemedText>
          OAuth confirme l’identité et les pièces, PAS l’autorisation
          d’écriture. Seul le serveur utilise la clé d’intégration. Aucun envoi
          dans la file normale.
        </ThemedText>
        <ThemedText>
          Statut :{" "}
          {status
            ? !status.enabled
              ? "désactivé"
              : status.connected
                ? "connecté"
                : "non connecté"
            : "non vérifié"}
        </ThemedText>
        {status?.connected ? (
          <ThemedText>
            Expiration :{" "}
            {status.expiresAt
              ? new Date(status.expiresAt).toLocaleString()
              : "inconnue"}
          </ThemedText>
        ) : null}
        {error ? (
          <ThemedText style={styles.error}>Erreur : {error}</ThemedText>
        ) : null}
        {message ? <ThemedText>{message}</ThemedText> : null}
        {device ? (
          <View style={styles.section}>
            <ThemedText style={styles.title}>
              Code : {device.userCode}
            </ThemedText>
            <ThemedText>
              Vérifiez le compte et le projet dans le navigateur. N’approuvez
              jamais un code non sollicité. Revenez manuellement dans OUVRO
              après validation ; le sondage reprend au premier plan au rythme
              imposé par le serveur.
            </ThemedText>
            {action("Ouvrir la vérification ARCHIDOC", () => {
              void Linking.openURL(device.url).catch(() =>
                setError("BROWSER_OPEN_FAILED"),
              );
            })}
            <DevAction
              label="Je suis revenu(e) — vérifier"
              onPress={() => {
                void poll();
              }}
            />
            <DevAction label="Annuler l’autorisation" onPress={cancel} />
          </View>
        ) : (
          <DevAction
            label="Démarrer l’autorisation appareil"
            onPress={() => {
              void start();
            }}
            disabled={busy}
          />
        )}
        <DevAction
          label="Vérifier le statut"
          onPress={() => {
            void checkStatus();
          }}
          disabled={busy}
        />
        <DevAction
          label="Lire les pièces réelles"
          onPress={() => {
            void readRooms();
          }}
          disabled={busy || !status?.connected}
        />
        {rooms ? (
          <View style={styles.section}>
            <ThemedText style={styles.title}>
              Pièces ({rooms.length})
            </ThemedText>
            {rooms.map((room, i) => (
              <ThemedText key={`${room.reference}-${i}`}>
                {room.reference} — {room.name} {room.floor} {room.roomNumber}
              </ThemedText>
            ))}
          </View>
        ) : null}
        {fixtureReady ? (
          <View style={styles.section}>
            <ThemedText style={styles.title}>
              Captures synthétiques · destination de développement figée
            </ThemedText>
            {(["reserve", "defaut"] as const).map((type) => {
              const capture = report?.captures.find((c) => c.type === type);
              return (
                <View key={type} style={styles.section}>
                  <ThemedText>
                    {type} → {fixtureRefs[type]}
                  </ThemedText>
                  {capture ? (
                    <ThemedText>
                      localId : {capture.localId} · HTTP :{" "}
                      {capture.httpStatus ?? "en attente"} · ARCHIDOC ID :{" "}
                      {capture.archidocSnagId ?? "en attente"} · {capture.phase}{" "}
                      · replay : {capture.replay}
                      {capture.error ? ` · ${capture.error}` : ""}
                    </ThemedText>
                  ) : null}
                  {!capture || capture.phase === "pending" ? (
                    <DevAction
                      label={`Soumettre ${type} (développement uniquement)`}
                      onPress={() => confirm(type, "submit")}
                      disabled={busy}
                    />
                  ) : null}
                  {capture?.phase === "uncertain" ? (
                    <DevAction
                      label={`Réessayer ${type} avec le même localId`}
                      onPress={() => confirm(type, "retry")}
                      disabled={busy}
                    />
                  ) : null}
                  {capture?.phase === "success" &&
                  capture.replay === "not_requested" ? (
                    <DevAction
                      label={`Rejouer ${type} une seule fois`}
                      onPress={() => confirm(type, "replay")}
                      disabled={busy}
                    />
                  ) : null}
                </View>
              );
            })}
            <ThemedText>
              Lecture des valeurs enregistrées : en attente (session ARCHIDOC
              nécessaire).
            </ThemedText>
            {report
              ? action("Copier le rapport sans identifiants secrets", () => {
                  void Clipboard.setStringAsync(sanitizedReport);
                })
              : null}
            {action(
              "Actualiser le rapport",
              () => {
                void devCaptureRequest(project, "status")
                  .then(setReport)
                  .catch((e) => setError(describe(e)));
              },
              busy,
            )}
          </View>
        ) : null}
        {!fixtureReady && report
          ? action("Copier le rapport des captures existantes", () => {
              void Clipboard.setStringAsync(sanitizedReport);
            })
          : null}
        <DevAction
          label="Déconnecter ARCHIDOC"
          onPress={() => {
            void logout();
          }}
          disabled={busy}
        />
      </ScrollView>
    </BackgroundView>
  );
}

function DevAction({
  label,
  onPress,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={[styles.button, disabled && styles.disabled]}
    >
      <ThemedText style={styles.buttonText}>{label}</ThemedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 20, gap: 14 },
  title: { fontSize: 18, fontWeight: "700" },
  section: { gap: 12, marginVertical: 8 },
  button: { backgroundColor: "#155D9B", padding: 14, borderRadius: 9 },
  buttonText: { color: "#FFFFFF", fontWeight: "600" },
  disabled: { opacity: 0.45 },
  error: { color: "#B42318" },
});
