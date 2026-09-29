import React, { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Linking, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ThemedText } from "@/components/ThemedText";
import { BackgroundView } from "@/components/BackgroundView";
import { authStatus, clearRoomAccess, logoutArchidoc, nativeOAuth, onRoomAccessLoss, roomAccessEpoch } from "@/lib/archidoc-auth";
import { fetchProjectRooms, ProjectRoomsApiError } from "@/lib/archidoc-api";
import { OAuthError, type Status } from "@/lib/archidoc-oauth-protocol";
import type { ProjectRoom } from "@/lib/archidoc-types";
import { isUserGrantDenial } from "@/lib/auth-access-policy";
import { nativeDevTestEnabled, OUVRO_DEV_INTEGRATION_PROJECT } from "../../shared/archidoc-oauth-profile";

const project = OUVRO_DEV_INTEGRATION_PROJECT;
const enabled = nativeDevTestEnabled(process.env.NODE_ENV, process.env.EXPO_PUBLIC_ARCHIDOC_OAUTH_DEV_ENABLED, Platform.OS);

// Never render raw server messages: only protocol codes and HTTP status (not credentials).
function describe(error: unknown): string {
  if (error instanceof OAuthError || error instanceof ProjectRoomsApiError) {
    const code = error instanceof OAuthError ? error.code : error.code;
    const safeCode = code && /^[a-zA-Z0-9_-]{1,80}$/.test(code) ? code : "UNKNOWN_ERROR";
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
  const mounted = useRef(true);
  const serial = useRef(false);
  const generation = useRef(0);

  const fail = useCallback((e: unknown) => {
    if (!mounted.current) return;
    setError(describe(e));
    setMessage("");
    setRooms(undefined);
    if (e instanceof OAuthError && e.code !== "CANCELLED" && e.code !== "NETWORK_OFFLINE") {
      clearRoomAccess(project);
      setStatus(undefined);
    }
    if (e instanceof ProjectRoomsApiError && [401, 403, 404].includes(e.status)) {
      clearRoomAccess(project);
      setStatus(undefined);
      if (isUserGrantDenial(e.status, e.code)) void nativeOAuth.forget(project).catch(err => {
        if (mounted.current) setError(`${describe(e)}; forget: ${describe(err)}`);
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
      setMessage(next.connected ? "Connexion vérifiée." : next.enabled ? "Aucune connexion active pour ce projet." : "Authentification ARCHIDOC désactivée.");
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
      if (mounted.current && current === generation.current && !(e instanceof OAuthError && e.code === "CANCELLED")) {
        setDevice(undefined);
        clearRoomAccess(project);
        setStatus(undefined);
        fail(e);
      }
    } finally { serial.current = false; }
  }, [checkStatus, fail]);

  useEffect(() => {
    mounted.current = true;
    if (enabled) void checkStatus();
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
  }, [checkStatus]);

  useEffect(() => {
    if (!device) return;
    const timer = setInterval(() => { void poll(); }, 1000);
    const foreground = AppState.addEventListener("change", state => {
      if (state === "active") void poll();
    });
    return () => { clearInterval(timer); foreground.remove(); };
  }, [device, poll]);

  const start = async () => {
    if (busy || device) return;
    setBusy(true); setError(""); setMessage(""); setRooms(undefined);
    const current = ++generation.current;
    try {
      const next = await nativeOAuth.begin(project);
      if (!mounted.current || current !== generation.current) return;
      // Only the public user code and validated URL enter UI state.
      setDevice({ userCode: next.user_code, url: next.url });
      try { await Linking.openURL(next.url); }
      catch { if (mounted.current) setError("BROWSER_OPEN_FAILED — utilisez « Ouvrir la vérification »."); }
    } catch (e) {
      if (mounted.current && current === generation.current) {
        clearRoomAccess(project);
        setStatus(undefined);
        fail(e);
      }
    } finally { if (mounted.current && current === generation.current) setBusy(false); }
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
    setBusy(true); setError(""); setRooms(undefined);
    const current = generation.current;
    try {
      const next = await authStatus(project);
      if (!next.enabled || !next.connected) throw new OAuthError(next.enabled ? "LOGIN_REQUIRED" : "ROOM_AUTH_UNAVAILABLE");
      const accessEpoch = roomAccessEpoch(project);
      const actual = await fetchProjectRooms(project);
      if (!mounted.current || current !== generation.current) return;
      if (accessEpoch !== roomAccessEpoch(project)) throw new OAuthError("CANCELLED");
      setStatus(next);
      setRooms(actual);
      setMessage(`${actual.length} pièce(s) lue(s) depuis ARCHIDOC.`);
    } catch (e) { if (mounted.current && current === generation.current) fail(e); }
    finally { if (mounted.current && current === generation.current) setBusy(false); }
  };

  const logout = async () => {
    cancel();
    setBusy(true); setRooms(undefined); setStatus(undefined); setError("");
    const current = generation.current;
    try {
      const confirmed = await logoutArchidoc();
      if (mounted.current && current === generation.current) setMessage(confirmed ? "Déconnexion et révocation confirmées." : "Identifiants locaux effacés ; révocation distante non confirmée.");
    } catch (e) { if (mounted.current && current === generation.current) fail(e); }
    finally { if (mounted.current && current === generation.current) setBusy(false); }
  };

  if (!enabled) return null;
  const action = (label: string, onPress: () => void, disabled = false) => (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={[styles.button, disabled && styles.disabled]}>
      <ThemedText style={styles.buttonText}>{label}</ThemedText>
    </Pressable>
  );
  return <BackgroundView style={styles.container}>
    <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 30 }]}>
      <ThemedText style={styles.title}>ARCHIDOC development test</ThemedText>
      <ThemedText>Lecture seule · projet : {project}</ThemedText>
      <ThemedText>Ce projet de test n’est pas disponible dans le sélecteur de captures. Ne soumettez aucune capture.</ThemedText>
      <ThemedText>Statut : {status ? !status.enabled ? "désactivé" : status.connected ? "connecté" : "non connecté" : "non vérifié"}</ThemedText>
      {status?.connected ? <ThemedText>Expiration : {status.expiresAt ? new Date(status.expiresAt).toLocaleString() : "inconnue"}</ThemedText> : null}
      {error ? <ThemedText style={styles.error}>Erreur : {error}</ThemedText> : null}
      {message ? <ThemedText>{message}</ThemedText> : null}
      {device ? <View style={styles.section}>
        <ThemedText style={styles.title}>Code : {device.userCode}</ThemedText>
        <ThemedText>Vérifiez le compte et le projet dans le navigateur. N’approuvez jamais un code non sollicité. Revenez manuellement dans OUVRO après validation ; le sondage reprend au premier plan au rythme imposé par le serveur.</ThemedText>
        {action("Ouvrir la vérification ARCHIDOC", () => { void Linking.openURL(device.url).catch(() => setError("BROWSER_OPEN_FAILED")); })}
        {action("Je suis revenu(e) — vérifier", () => { void poll(); })}
        {action("Annuler l’autorisation", cancel)}
      </View> : action("Démarrer l’autorisation appareil", () => { void start(); }, busy)}
      {action("Vérifier le statut", () => { void checkStatus(); }, busy)}
      {action("Lire les pièces réelles", () => { void readRooms(); }, busy || !status?.connected)}
      {rooms ? <View style={styles.section}>
        <ThemedText style={styles.title}>Pièces ({rooms.length})</ThemedText>
        {rooms.map((room, i) => <ThemedText key={`${room.reference}-${i}`}>{room.reference} — {room.name} {room.floor} {room.roomNumber}</ThemedText>)}
      </View> : null}
      {action("Déconnecter ARCHIDOC", () => { void logout(); }, busy)}
    </ScrollView>
  </BackgroundView>;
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