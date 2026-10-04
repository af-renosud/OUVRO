import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AppState,
  FlatList,
  Linking,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Feather } from "@expo/vector-icons";
import { ArchidocConnection } from "@/components/ArchidocConnection";
import { ArchidocRoomPicker } from "@/components/ArchidocRoomPicker";
import { ThemedText } from "@/components/ThemedText";
import { BorderRadius, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/useTheme";
import { getApiUrl } from "@/lib/query-client";
import { logoutArchidoc, onRoomAccessLoss } from "@/lib/archidoc-auth";
import { OAuthError } from "@/lib/archidoc-oauth-protocol";
import { ProjectRoomsApiError } from "@/lib/archidoc-api";
import type { RoomSelection } from "@/lib/archidoc-types";
import {
  getProjectRoomsOfflineFirst,
  type ProjectRoomListResult,
} from "@/lib/offline-rooms";

type Bootstrap =
  | { kind: "loading" }
  | { kind: "unavailable" }
  | { kind: "error" }
  | { kind: "ready"; projectId: string };

type RoomState =
  | { kind: "loading" }
  | { kind: "ready"; result: ProjectRoomListResult }
  | { kind: "message"; title: string; detail: string };

function roomError(error: unknown): RoomState {
  if (error instanceof OAuthError || error instanceof ProjectRoomsApiError) {
    if (
      error.code === "LOGIN_REQUIRED" ||
      error.code === "invalid_token" ||
      error.code === "IDENTITY_CHANGED" ||
      error.status === 401
    ) {
      return {
        kind: "message",
        title: "Connexion requise ou expirée",
        detail: "Connectez ARCHIDOC pour consulter les pièces de ce projet.",
      };
    }
    if ([403, 404].includes(error.status)) {
      return {
        kind: "message",
        title: "Accès aux pièces refusé",
        detail: "Vérifiez l’autorisation de ce projet dans ARCHIDOC.",
      };
    }
    if (error.code === "ROOM_AUTH_UNAVAILABLE") {
      return {
        kind: "message",
        title: "Pièces indisponibles",
        detail: "La consultation ARCHIDOC n’est pas activée pour ce projet.",
      };
    }
  }
  return {
    kind: "message",
    title: "Connexion aux pièces impossible",
    detail:
      "Aucune liste n’est affichée. Vérifiez votre connexion puis réessayez.",
  };
}

function Action({
  label,
  icon,
  onPress,
  disabled = false,
}: {
  label: string;
  icon: "refresh-cw" | "log-out" | "external-link";
  onPress: () => void;
  disabled?: boolean;
}) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.action,
        { borderColor: theme.border, backgroundColor: theme.backgroundDefault },
        { opacity: disabled ? 0.45 : pressed ? 0.7 : 1 },
      ]}
    >
      <Feather name={icon} size={17} color={theme.primary} />
      <ThemedText type="small" style={{ color: theme.primary }}>
        {label}
      </ThemedText>
    </Pressable>
  );
}

function LoadingLabels() {
  const { theme } = useTheme();
  return (
    <View accessibilityLabel="Chargement des pièces" style={styles.skeleton}>
      <ThemedText type="small">
        Vérification et chargement des pièces…
      </ThemedText>
      {[0, 1, 2, 3].map((row) => (
        <View
          key={row}
          style={[
            styles.skeletonRow,
            { backgroundColor: theme.backgroundDefault },
          ]}
        >
          <View
            style={[
              styles.skeletonLine,
              { width: "62%", backgroundColor: theme.border },
            ]}
          />
          <View
            style={[
              styles.skeletonLine,
              { width: "38%", backgroundColor: theme.border },
            ]}
          />
        </View>
      ))}
    </View>
  );
}

function ProjectRooms({ projectId }: { projectId: string }) {
  const { theme } = useTheme();
  const [state, setState] = useState<RoomState>({
    kind: "message",
    title: "Connexion requise",
    detail: "Connectez ARCHIDOC pour consulter les pièces de ce projet.",
  });
  const [disconnecting, setDisconnecting] = useState(false);
  const [connected, setConnected] = useState(false);
  const [disconnectError, setDisconnectError] = useState("");
  const [roomSelection, setRoomSelection] = useState<RoomSelection>();
  const mounted = useRef(false);
  const generation = useRef(0);
  const disconnectPending = useRef(false);

  const reload = useCallback(() => {
    if (!mounted.current || disconnectPending.current) return;
    const request = ++generation.current;
    setRoomSelection(undefined);
    setState({ kind: "loading" });
    void getProjectRoomsOfflineFirst(projectId).then(
      (result) => {
        if (mounted.current && generation.current === request) {
          setState({ kind: "ready", result });
        }
      },
      (error: unknown) => {
        if (mounted.current && generation.current === request) {
          setState(roomError(error));
        }
      },
    );
  }, [projectId]);

  const connectionReady = useCallback(() => {
    if (!mounted.current || disconnectPending.current) return;
    setConnected(true);
    reload();
  }, [reload]);

  useEffect(() => {
    mounted.current = true;
    const stop = onRoomAccessLoss((project, preserved) => {
      if (project && project !== projectId) return;
      setRoomSelection(undefined);
      if (!preserved) setConnected(false);
      ++generation.current;
      setState({
        kind: "message",
        title: "Accès aux pièces interrompu",
        detail:
          "L’accès a expiré ou a été retiré. Vérifiez la connexion avant de recharger les pièces.",
      });
    });
    const foreground = AppState.addEventListener("change", (next) => {
      if (next !== "active") {
        setRoomSelection(undefined);
        ++generation.current;
        setState({
          kind: "message",
          title: "Vérification de la connexion",
          detail: "Les pièces seront relues après vérification de l’accès.",
        });
      }
    });
    // ArchidocConnection invokes reload only after status is connected.
    // An eager unauthenticated read can otherwise invalidate device consent.
    return () => {
      mounted.current = false;
      ++generation.current;
      stop();
      foreground.remove();
    };
  }, [projectId, reload]);

  const disconnect = async () => {
    if (disconnectPending.current) return;
    disconnectPending.current = true;
    setRoomSelection(undefined);
    setConnected(false);
    ++generation.current;
    setState({
      kind: "message",
      title: "Déconnexion",
      detail: "La liste des pièces a été effacée.",
    });
    setDisconnectError("");
    setDisconnecting(true);
    try {
      const confirmed = await logoutArchidoc();
      if (!mounted.current) return;
      setState({
        kind: "message",
        title: "Liste des pièces effacée",
        detail:
          "Une nouvelle connexion est nécessaire pour consulter les pièces.",
      });
      if (!confirmed) {
        setDisconnectError(
          "La révocation distante n’a pas été confirmée. Réessayez la déconnexion.",
        );
      }
    } catch {
      if (mounted.current) {
        setDisconnectError(
          "Déconnexion non confirmée. Aucune pièce n’est affichée. Réessayez.",
        );
      }
    } finally {
      disconnectPending.current = false;
      if (mounted.current) setDisconnecting(false);
    }
  };

  const result = state.kind === "ready" ? state.result : undefined;
  const validSelection =
    roomSelection?.projectId === projectId &&
    result?.rooms.some((room) => room.reference === roomSelection.reference)
      ? roomSelection
      : undefined;
  // Hide stale selections synchronously; never carry them through reauthorization.
  if (roomSelection && !validSelection) setRoomSelection(undefined);
  return (
    <FlatList
      data={result?.rooms ?? []}
      keyExtractor={(room) => room.reference}
      contentContainerStyle={styles.list}
      ListHeaderComponent={
        <View style={styles.listHeader}>
          <View
            style={[
              styles.connection,
              {
                borderColor: theme.border,
                backgroundColor: theme.backgroundDefault,
              },
            ]}
          >
            <ThemedText type="h4">Connexion au projet</ThemedText>
            <ArchidocConnection
              projectId={projectId}
              onConnected={connectionReady}
            />
          </View>
          <View style={styles.actions}>
            <Action
              label="Actualiser"
              icon="refresh-cw"
              onPress={reload}
              disabled={!connected || state.kind === "loading" || disconnecting}
            />
            <Action
              label={disconnecting ? "Déconnexion…" : "Déconnecter"}
              icon="log-out"
              onPress={() => void disconnect()}
              disabled={disconnecting}
            />
          </View>
          {disconnectError ? (
            <ThemedText
              accessibilityRole="alert"
              type="small"
              style={{ color: theme.error }}
            >
              {disconnectError}
            </ThemedText>
          ) : null}
          <View style={styles.selection}>
            <ThemedText type="h4">Choisir une pièce</ThemedText>
            <ArchidocRoomPicker
              projectId={projectId}
              rooms={result?.rooms ?? []}
              value={validSelection}
              onChange={setRoomSelection}
              loading={state.kind === "loading"}
              error={state.kind === "message"}
              disabled={disconnecting}
            />
            {validSelection ? (
              <>
                <ThemedText type="small">
                  Référence de localisation exacte
                </ThemedText>
                <ThemedText selectable>{validSelection.reference}</ThemedText>
              </>
            ) : null}
            <ThemedText type="small" style={{ color: theme.textSecondary }}>
              Sélection temporaire, non enregistrée et non envoyée.
            </ThemedText>
          </View>
          {result ? (
            <View style={styles.summary}>
              <ThemedText type="h3">
                {result.rooms.length} pièce
                {result.rooms.length === 1 ? "" : "s"}
              </ThemedText>
              <ThemedText type="small" style={{ color: theme.textSecondary }}>
                {result.fromCache
                  ? "Copie hors ligne autorisée"
                  : "Références ARCHIDOC"}
              </ThemedText>
            </View>
          ) : null}
        </View>
      }
      ListEmptyComponent={
        state.kind === "loading" ? (
          <LoadingLabels />
        ) : (
          <View style={[styles.message, { borderColor: theme.border }]}>
            <Feather
              name={state.kind === "ready" ? "grid" : "shield"}
              size={26}
              color={theme.primary}
            />
            <ThemedText type="h3">
              {state.kind === "message"
                ? state.title
                : "Aucune pièce dans ce projet"}
            </ThemedText>
            <ThemedText type="small" style={{ color: theme.textSecondary }}>
              {state.kind === "message"
                ? state.detail
                : "La connexion est autorisée, mais ARCHIDOC n’a renvoyé aucune pièce."}
            </ThemedText>
          </View>
        )
      }
      renderItem={({ item }) => (
        <View
          style={[
            styles.room,
            {
              backgroundColor: theme.backgroundDefault,
              borderColor: theme.border,
            },
          ]}
        >
          <ThemedText type="h3">
            {item.name.trim() ? item.name : item.reference}
          </ThemedText>
          <ThemedText
            type="small"
            selectable
            style={{ color: theme.textSecondary }}
          >
            {item.reference}
          </ThemedText>
        </View>
      )}
    />
  );
}

export default function ArchidocRoomsScreen() {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [bootstrap, setBootstrap] = useState<Bootstrap>({ kind: "loading" });
  const [openingCapture, setOpeningCapture] = useState(false);
  const [captureError, setCaptureError] = useState("");
  const generation = useRef(0);
  const mounted = useRef(false);
  const pending = useRef(false);
  const controller = useRef<AbortController | null>(null);

  const openCapture = async () => {
    if (openingCapture) return;
    setOpeningCapture(true);
    setCaptureError("");
    try {
      // Browser/BFF capture only; room consent and native writes remain unchanged.
      await Linking.openURL(new URL("/capture-pilot", getApiUrl()).toString());
    } catch {
      setCaptureError("Le navigateur n’a pas pu être ouvert. Réessayez.");
    } finally {
      setOpeningCapture(false);
    }
  };

  const recheck = useCallback((preserveConnection = false) => {
    if (!mounted.current) return;
    const request = ++generation.current;
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    pending.current = true;
    // Keep a pending device authorization mounted on return from the browser.
    // A changed project still remounts the keyed child; denial removes it.
    if (!preserveConnection) setBootstrap({ kind: "loading" });
    const timeout = setTimeout(() => abort.abort(), 20000);
    void (async () => {
      try {
        const response = await fetch(
          new URL("/api/auth/archidoc/native-rooms", getApiUrl()).toString(),
          { credentials: "include", cache: "no-store", signal: abort.signal },
        );
        if (!response.ok) throw new Error("BOOTSTRAP_FAILED");
        const policy: unknown = await response.json();
        if (
          !policy ||
          typeof policy !== "object" ||
          !("enabled" in policy) ||
          typeof policy.enabled !== "boolean"
        ) {
          throw new Error("INVALID_POLICY");
        }
        let next: Bootstrap = { kind: "unavailable" };
        if (policy.enabled) {
          if (
            !("projectId" in policy) ||
            typeof policy.projectId !== "string" ||
            !policy.projectId.trim()
          ) {
            throw new Error("INVALID_POLICY");
          }
          next = { kind: "ready", projectId: policy.projectId };
        }
        if (mounted.current && generation.current === request)
          setBootstrap(next);
      } catch {
        if (mounted.current && generation.current === request)
          setBootstrap({ kind: "error" });
      } finally {
        clearTimeout(timeout);
        if (generation.current === request) pending.current = false;
      }
    })();
  }, []);

  useEffect(() => {
    mounted.current = true;
    const stop = onRoomAccessLoss((project) => {
      // Pending policy cannot yet establish which project is authorized.
      // Invalidate it for every access loss; an active child handles its own loss.
      if (project && !pending.current) return;
      ++generation.current;
      controller.current?.abort();
      if (pending.current) setBootstrap({ kind: "error" });
      pending.current = false;
    });
    const foreground = AppState.addEventListener("change", (state) => {
      if (state === "active") recheck(true);
    });
    void Promise.resolve().then(() => recheck(true));
    return () => {
      mounted.current = false;
      ++generation.current;
      controller.current?.abort();
      foreground.remove();
      stop();
    };
  }, [recheck]);

  return (
    <View
      style={[
        styles.screen,
        {
          backgroundColor: theme.backgroundRoot,
          paddingTop: insets.top + Spacing.lg,
        },
      ]}
    >
      <View style={styles.heading}>
        <ThemedText
          type="small"
          style={{ color: theme.primary, letterSpacing: 1.5 }}
        >
          ARCHIDOC
        </ThemedText>
        <ThemedText type="h1">Pièces</ThemedText>
        <ThemedText type="small" style={{ color: theme.textSecondary }}>
          Noms et références du projet. Cette connexion reste en lecture seule.
        </ThemedText>
        <Action
          label={
            openingCapture
              ? "Ouverture…"
              : "Test photo défaut dans le navigateur"
          }
          icon="external-link"
          onPress={() => void openCapture()}
          disabled={openingCapture}
        />
        <ThemedText type="small" style={{ color: theme.textSecondary }}>
          Un nouveau consentement de capture est nécessaire dans le navigateur
          pour le compte et le projet approuvés. Aucun envoi depuis cet écran.
        </ThemedText>
        {captureError ? (
          <ThemedText
            accessibilityRole="alert"
            type="small"
            style={{ color: theme.error }}
          >
            {captureError}
          </ThemedText>
        ) : null}
      </View>
      {bootstrap.kind === "ready" ? (
        <ProjectRooms
          key={bootstrap.projectId}
          projectId={bootstrap.projectId}
        />
      ) : (
        <View style={styles.bootstrap}>
          {bootstrap.kind === "loading" ? (
            <LoadingLabels />
          ) : (
            <>
              <View style={[styles.message, { borderColor: theme.border }]}>
                <Feather
                  name={bootstrap.kind === "error" ? "wifi-off" : "lock"}
                  size={28}
                  color={theme.primary}
                />
                <ThemedText type="h3">
                  {bootstrap.kind === "error"
                    ? "Vérification indisponible"
                    : "Pièces indisponibles"}
                </ThemedText>
                <ThemedText type="small" style={{ color: theme.textSecondary }}>
                  {bootstrap.kind === "error"
                    ? "Impossible de vérifier le projet autorisé. Aucune pièce n’est affichée."
                    : "La consultation des pièces ARCHIDOC n’est pas activée pour cette application."}
                </ThemedText>
              </View>
              <Action label="Réessayer" icon="refresh-cw" onPress={recheck} />
            </>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  heading: {
    paddingHorizontal: Spacing.lg,
    gap: Spacing.sm,
    paddingBottom: Spacing.lg,
  },
  bootstrap: { paddingHorizontal: Spacing.lg, gap: Spacing.md },
  list: { paddingHorizontal: Spacing.lg, paddingBottom: 140 },
  listHeader: { gap: Spacing.md, marginBottom: Spacing.md },
  connection: {
    borderWidth: 1,
    borderRadius: BorderRadius.lg,
    padding: Spacing.md,
  },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: Spacing.sm },
  action: {
    minHeight: Spacing.touchTarget,
    borderWidth: 1,
    borderRadius: BorderRadius.md,
    paddingHorizontal: Spacing.md,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: Spacing.sm,
  },
  summary: { gap: Spacing.xs, marginTop: Spacing.sm },
  selection: { gap: Spacing.sm },
  message: {
    borderWidth: 1,
    borderRadius: BorderRadius.lg,
    padding: Spacing.lg,
    gap: Spacing.md,
  },
  room: {
    borderWidth: 1,
    borderRadius: BorderRadius.md,
    padding: Spacing.md,
    gap: Spacing.sm,
    marginBottom: Spacing.sm,
  },
  skeleton: { gap: Spacing.sm },
  skeletonRow: {
    borderRadius: BorderRadius.md,
    padding: Spacing.md,
    gap: Spacing.sm,
  },
  skeletonLine: { height: 14, borderRadius: BorderRadius.xs },
});
