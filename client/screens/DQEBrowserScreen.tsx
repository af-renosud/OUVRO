import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useState,
} from "react";
import {
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  useNavigation,
  usePreventRemove,
  useRoute,
  type RouteProp,
} from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useHeaderHeight } from "@react-navigation/elements";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Feather } from "@expo/vector-icons";
import NetInfo from "@react-native-community/netinfo";
import { visibleDQEProject } from "@/lib/dqe-offline-navigation";
import { ThemedText } from "@/components/ThemedText";
import { BackgroundView } from "@/components/BackgroundView";
import { DQESelectionSheet } from "@/components/dqe/DQESelectionSheet";
import { DQEResultCard } from "@/components/dqe/DQEResultCard";
import { useTheme } from "@/hooks/useTheme";
import { refreshProjectDQE } from "@/lib/archidoc-api";
import {
  projectDQECache,
  type ProjectDQEResult,
} from "@/lib/project-dqe-cache";
import {
  getContractorsOfflineFirst,
  offlineContractorsService,
  type ContractorListResult,
} from "@/lib/offline-contractors";
import {
  buildDQEFacets,
  contractorFromKey,
  contractorKey,
  contractorLabel,
  dqeBrowseReducer,
  filterDQEItems,
  hasDQEFilters,
  initialDQEState,
  itemContractorId,
  type DQEFilters,
} from "@/lib/dqe-filters";
import type { RootStackParamList } from "@/navigation/RootStackNavigator";
import { styles } from "./dqe-browser.styles";

const CONTRACTOR_QUERY_KEY = ["archidoc-contractors"];

export default function DQEBrowserScreen() {
  const route = useRoute<RouteProp<RootStackParamList, "DQEBrowser">>();
  // Remount the complete browsing session if a mounted route changes project.
  return <ProjectDQEBrowser key={route.params.projectId} {...route.params} />;
}

function ProjectDQEBrowser({
  projectId,
  projectName,
}: RootStackParamList["DQEBrowser"]) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const headerHeight = useHeaderHeight();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const queryClient = useQueryClient();
  const [state, dispatch] = useReducer(
    dqeBrowseReducer,
    projectId,
    initialDQEState,
  );
  const [sheet, setSheet] = useState<"lot" | "contractor" | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [cacheLoaded, setCacheLoaded] = useState(false);
  const [webAuthorized, setWebAuthorized] = useState(false);
  // Production web reads retain the existing server access boundary.
  const allowCache =
    Platform.OS !== "web" || process.env.NODE_ENV !== "production";
  const projectQuery = useQuery({
    queryKey: ["project-dqe", projectId],
    queryFn: async () => {
      try {
        const fresh = await refreshProjectDQE(projectId);
        setWebAuthorized(true);
        return fresh;
      } catch (error) {
        setWebAuthorized(false);
        if (!allowCache || projectDQECache.isDenied(projectId)) {
          // Drop retained data, not just the current error: retries replace
          // errors and must never restore a denied snapshot.
          queryClient.setQueryData<ProjectDQEResult>(
            ["project-dqe", projectId],
            {
              project: null,
              cachedAt: "",
              fromCache: false,
              persisted: false,
            },
          );
        }
        throw error;
      }
    },
    enabled: cacheLoaded,
    networkMode: "always",
    retry: false,
    staleTime: 0,
  });
  useEffect(() => {
    let mounted = true;
    void (async () => {
      const saved = allowCache
        ? await projectDQECache.read(projectId)
        : undefined;
      if (!mounted) return;
      if (saved)
        queryClient.setQueryData<ProjectDQEResult>(
          ["project-dqe", projectId],
          saved,
        );
      setCacheLoaded(true);
    })();
    return () => {
      mounted = false;
    };
  }, [projectId, queryClient, allowCache]);
  useEffect(() => {
    let wasOffline = false;
    return NetInfo.addEventListener((connection) => {
      const disconnected =
        connection.isConnected === false ||
        connection.isInternetReachable === false;
      setOffline(disconnected);
      if (wasOffline && !disconnected && cacheLoaded)
        void projectQuery.refetch();
      wasOffline = disconnected;
    });
  }, [cacheLoaded, projectQuery.refetch]);
  const contractorQuery = useQuery<ContractorListResult>({
    queryKey: CONTRACTOR_QUERY_KEY,
    queryFn: getContractorsOfflineFirst,
    staleTime: 1000 * 60 * 10,
  });

  useEffect(() => {
    // Reconnect refreshes happen in the service, outside React Query.
    return offlineContractorsService.subscribe(() => {
      const cached = offlineContractorsService.getCached();
      if (cached)
        queryClient.setQueryData<ContractorListResult>(CONTRACTOR_QUERY_KEY, {
          contractors: cached.contractors,
          cachedAt: cached.cachedAt,
          fromCache: false,
        });
    });
  }, [queryClient]);

  const backWithinDQE = useCallback(() => {
    if (expandedId !== null) setExpandedId(null);
    else dispatch({ type: "modify" });
  }, [expandedId]);
  // Native back, swipe-back and Android hardware back follow the same hierarchy.
  usePreventRemove(
    state.mode === "results" && !!projectQuery.data?.project,
    backWithinDQE,
  );
  useLayoutEffect(() => {
    navigation.setOptions({
      headerLeft: () => (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            state.mode === "results"
              ? expandedId !== null
                ? "Revenir aux résultats"
                : "Revenir aux filtres"
              : "Revenir au projet"
          }
          onPress={() => {
            if (state.mode === "results") backWithinDQE();
            else navigation.goBack();
          }}
          style={styles.iconButton}
        >
          <Feather name="chevron-left" size={26} color={theme.text} />
        </Pressable>
      ),
    });
  }, [navigation, state.mode, expandedId, backWithinDQE, theme.text]);

  const denied = [401, 403].includes(
    (projectQuery.error as { status?: number } | null)?.status ?? 0,
  );
  const project = visibleDQEProject(
    projectQuery.data,
    denied || projectDQECache.isDenied(projectId),
    allowCache,
    webAuthorized,
  );
  const names = useMemo(
    () =>
      new Map(
        (contractorQuery.data?.contractors ?? []).map((contractor) => [
          contractor.id,
          contractor.name,
        ]),
      ),
    [contractorQuery.data],
  );
  const visibleFilters = state.mode === "results" ? state.applied : state.draft;
  const matches = useMemo(
    () =>
      filterDQEItems(
        project?.items ?? [],
        project?.lotContractors ?? {},
        visibleFilters,
      ),
    [project, visibleFilters],
  );
  const facets = useMemo(
    () =>
      buildDQEFacets(
        project?.items ?? [],
        project?.lotContractors ?? {},
        state.draft,
        names,
      ),
    [project, state.draft, names],
  );
  const hasUnknownNames = (project?.items ?? []).some((item) => {
    const id = itemContractorId(item, project?.lotContractors ?? {});
    return id !== null && !names.get(id)?.trim();
  });
  const selectedContractorKey = state.draft.contractor
    ? contractorKey(
        state.draft.contractor.kind === "assigned"
          ? state.draft.contractor.id
          : null,
      )
    : null;
  const selectedContractorLabel = (filters: DQEFilters) =>
    filters.contractor
      ? contractorLabel(
          filters.contractor.kind === "assigned" ? filters.contractor.id : null,
          names,
        )
      : "Toutes les entreprises";
  const edit = (change: Partial<DQEFilters>) =>
    dispatch({ type: "edit", filters: { ...state.draft, ...change } });
  const reset = () => {
    setExpandedId(null);
    dispatch({ type: "reset" });
  };
  const modify = () => {
    setExpandedId(null);
    dispatch({ type: "modify" });
  };
  const primaryButton = (
    label: string,
    onPress: () => void,
    disabled = false,
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.primary,
        { backgroundColor: theme.primary, opacity: disabled ? 0.45 : 1 },
      ]}
    >
      <ThemedText style={[styles.primaryText, { color: theme.buttonText }]}>
        {label}
      </ThemedText>
    </Pressable>
  );
  const link = (label: string, onPress: () => void) => (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={styles.secondary}
    >
      <ThemedText type="link">{label}</ThemedText>
    </Pressable>
  );
  const context = (
    <>
      <ThemedText
        type="small"
        style={[styles.context, { color: theme.textSecondary }]}
      >
        {project?.name || projectName} · DQE
      </ThemedText>
      <View style={[styles.notice, { borderColor: theme.border }]}>
        <ThemedText type="small" accessibilityLiveRegion="polite">
          {offline ? "Hors ligne. " : ""}
          {projectQuery.isError || projectQuery.data?.fromCache || offline
            ? "DQE enregistré — données potentiellement anciennes. "
            : "DQE actualisé. "}
          {projectQuery.data?.cachedAt
            ? `Dernière récupération : ${new Date(projectQuery.data.cachedAt).toLocaleString("fr-FR")}. `
            : ""}
          {projectQuery.data?.persisted === false
            ? "Enregistrement sur cet appareil impossible : cette version ne sera pas disponible après fermeture. "
            : ""}
          Les pièces jointes nécessitent une connexion.
        </ThemedText>
        {primaryButton(
          projectQuery.isFetching ? "Actualisation…" : "Actualiser le DQE",
          () => {
            void projectQuery.refetch();
          },
          projectQuery.isFetching,
        )}
      </View>
    </>
  );
  const notice =
    contractorQuery.isError ||
    contractorQuery.data?.fromCache ||
    contractorQuery.isPending ||
    hasUnknownNames ? (
      <View style={[styles.notice, { borderColor: theme.border }]}>
        <ThemedText type="small" accessibilityLiveRegion="polite">
          {contractorQuery.isPending
            ? "Chargement des noms d’entreprises…"
            : contractorQuery.data?.fromCache
              ? "Noms d’entreprises issus de leur cache séparé. Leur synchronisation est indépendante des articles DQE."
              : contractorQuery.isError
                ? "Noms d’entreprises indisponibles. Les affectations restent consultables par identifiant."
                : "Certains noms d’entreprises sont indisponibles. Ces articles restent attribués : leur identifiant est affiché."}
        </ThemedText>
        {!contractorQuery.isPending
          ? link("Réessayer les noms", () => {
              void contractorQuery.refetch();
            })
          : null}
      </View>
    ) : null;

  const filterControl = (
    title: string,
    label: string,
    count: number,
    kind: "lot" | "contractor",
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title} : ${label}. ${count} choix. Ouvrir la sélection`}
      onPress={() => {
        Keyboard.dismiss();
        setSheet(kind);
      }}
      style={[
        styles.selector,
        { backgroundColor: theme.backgroundDefault, borderColor: theme.border },
      ]}
    >
      <View style={styles.selectorText}>
        <ThemedText type="small" style={{ color: theme.textSecondary }}>
          {title} · {count} choix
        </ThemedText>
        <ThemedText type="h3">{label}</ThemedText>
      </View>
      <Feather name="chevron-down" size={22} color={theme.primary} />
    </Pressable>
  );
  const discovery = (
    <>
      {context}
      <ThemedText type="h1" accessibilityRole="header" style={styles.title}>
        Trouver un article DQE
      </ThemedText>
      <ThemedText style={[styles.guidance, { color: theme.textSecondary }]}>
        Recherchez un article, choisissez un lot ou une entreprise. Vous pouvez
        combiner les critères.
      </ThemedText>
      <ThemedText type="small" style={{ marginBottom: 8 }}>
        Description ou référence
      </ThemedText>
      <View
        style={[
          styles.search,
          {
            borderColor: theme.border,
            backgroundColor: theme.backgroundDefault,
          },
        ]}
      >
        <Feather name="search" size={20} color={theme.textSecondary} />
        <TextInput
          accessibilityLabel="Rechercher une description, un identifiant, un lot ou une étape"
          placeholder="Description, identifiant, lot, étape"
          placeholderTextColor={theme.textTertiary}
          value={state.draft.search}
          onChangeText={(search) => edit({ search })}
          autoCorrect={false}
          returnKeyType="search"
          onSubmitEditing={Keyboard.dismiss}
          style={[styles.input, { color: theme.text }]}
        />
        {state.draft.search ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Effacer la recherche"
            onPress={() => edit({ search: "" })}
            style={styles.iconButton}
          >
            <Feather name="x" size={20} color={theme.text} />
          </Pressable>
        ) : null}
      </View>
      {filterControl(
        "Lot",
        state.draft.lot === null
          ? "Tous les lots"
          : state.draft.lot
            ? `Lot ${state.draft.lot}`
            : "Lot non renseigné",
        facets.lots.length,
        "lot",
      )}
      {filterControl(
        "Entreprise",
        selectedContractorLabel(state.draft),
        facets.contractors.length,
        "contractor",
      )}
      {notice}
      <ThemedText
        type="small"
        style={{ color: theme.textSecondary, marginTop: 8 }}
      >
        Les sélections se croisent. Aucun article n’est affiché avant votre
        validation.
      </ThemedText>
      {primaryButton(
        `Afficher les résultats (${matches.length})`,
        () => {
          Keyboard.dismiss();
          dispatch({ type: "apply" });
        },
        !hasDQEFilters(state.draft),
      )}
      {!hasDQEFilters(state.draft) ? (
        <ThemedText
          type="small"
          style={{ color: theme.textSecondary, marginTop: 8 }}
        >
          Ajoutez au moins un critère, ou choisissez « Voir tout ».
        </ThemedText>
      ) : (
        link("Réinitialiser les filtres", reset)
      )}
      {link(`Voir tout (${project?.items?.length ?? 0} articles)`, () => {
        Keyboard.dismiss();
        dispatch({ type: "viewAll" });
      })}
    </>
  );
  const chips: { field: keyof DQEFilters; label: string }[] = [];
  if (state.applied.search.trim())
    chips.push({
      field: "search",
      label: `Recherche : ${state.applied.search.trim()}`,
    });
  if (state.applied.lot !== null)
    chips.push({
      field: "lot",
      label: state.applied.lot
        ? `Lot ${state.applied.lot}`
        : "Lot non renseigné",
    });
  if (state.applied.contractor)
    chips.push({
      field: "contractor",
      label: selectedContractorLabel(state.applied),
    });
  const resultHeader = (
    <>
      {context}
      <ThemedText
        type="h1"
        accessibilityRole="header"
        accessibilityLiveRegion="polite"
        style={styles.title}
      >
        {matches.length} article{matches.length !== 1 ? "s" : ""}
      </ThemedText>
      <View style={styles.chips}>
        {chips.map(({ field, label }) => (
          <Pressable
            key={field}
            accessibilityRole="button"
            accessibilityLabel={`Retirer le filtre ${label}`}
            onPress={() => {
              setExpandedId(null);
              dispatch({ type: "remove", field });
            }}
            style={[
              styles.chip,
              {
                borderColor: theme.border,
                backgroundColor: theme.backgroundDefault,
              },
            ]}
          >
            <ThemedText type="small" style={styles.chipText}>
              {label}
            </ThemedText>
            <Feather name="x" size={18} color={theme.textSecondary} />
          </Pressable>
        ))}
        {!chips.length ? (
          <ThemedText type="small">Tous les articles du projet</ThemedText>
        ) : null}
      </View>
      <View style={styles.actions}>
        {link("Modifier les filtres", modify)}
        {link("Tout réinitialiser", reset)}
      </View>
      {notice}
    </>
  );

  let body: React.ReactNode;
  if (projectQuery.isPending) {
    body = (
      <View
        style={styles.state}
        accessibilityLabel="Chargement du DQE"
        accessibilityRole="progressbar"
      >
        <ThemedText type="h2">Chargement du DQE…</ThemedText>
        {[0, 1, 2].map((key) => (
          <View
            key={key}
            style={[styles.skeleton, { backgroundColor: theme.borderLight }]}
          />
        ))}
      </View>
    );
  } else if (!project) {
    body = (
      <View style={styles.state}>
        <Feather name="alert-circle" size={36} color={theme.primary} />
        <ThemedText type="h2">
          {projectQuery.isError ? "DQE indisponible" : "Projet introuvable"}
        </ThemedText>
        <ThemedText>
          {projectQuery.isError
            ? "Impossible de charger le projet. Vérifiez votre connexion puis réessayez. Aucun DQE enregistré n’est disponible pour ce projet."
            : "Ce projet n’est plus disponible ou vous n’y avez plus accès."}
        </ThemedText>
        {primaryButton(
          projectQuery.isFetching ? "Nouvelle tentative…" : "Réessayer",
          () => {
            void projectQuery.refetch();
          },
          projectQuery.isFetching,
        )}
        {link("Revenir au projet", () => navigation.goBack())}
      </View>
    );
  } else if (!project.items?.length) {
    body = (
      <View style={styles.state}>
        {context}
        <Feather name="file-text" size={36} color={theme.primary} />
        <ThemedText type="h2">Aucun article DQE</ThemedText>
        <ThemedText>
          Ce projet ne contient pas encore d’articles DQE.
        </ThemedText>
        {primaryButton(
          projectQuery.isFetching ? "Actualisation…" : "Actualiser",
          () => {
            void projectQuery.refetch();
          },
          projectQuery.isFetching,
        )}
      </View>
    );
  } else body = discovery;

  return (
    <BackgroundView>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={[
          styles.page,
          {
            paddingTop: headerHeight + 16,
            paddingLeft: insets.left,
            paddingRight: insets.right,
          },
        ]}
      >
        {state.mode === "results" &&
        !projectQuery.isPending &&
        !!project?.items?.length ? (
          <FlatList
            data={matches}
            keyExtractor={(item) => item.id}
            contentContainerStyle={[
              styles.content,
              { paddingBottom: insets.bottom + 32 },
            ]}
            ListHeaderComponent={resultHeader}
            renderItem={({ item }) => (
              <DQEResultCard
                item={item}
                contractor={contractorLabel(
                  itemContractorId(item, project.lotContractors ?? {}),
                  names,
                )}
                expanded={expandedId === item.id}
                onToggle={() =>
                  setExpandedId(expandedId === item.id ? null : item.id)
                }
              />
            )}
            ListEmptyComponent={
              <View style={styles.state}>
                <Feather name="search" size={36} color={theme.primary} />
                <ThemedText type="h2">Aucun article correspondant</ThemedText>
                <ThemedText>
                  Essayez une autre recherche ou élargissez vos filtres.
                </ThemedText>
                {primaryButton("Modifier les filtres", modify)}
                {link("Réinitialiser", reset)}
              </View>
            }
          />
        ) : (
          <ScrollView
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            contentContainerStyle={[
              styles.content,
              { paddingBottom: insets.bottom + 32 },
            ]}
          >
            {body}
          </ScrollView>
        )}
      </KeyboardAvoidingView>
      {sheet ? (
        <DQESelectionSheet
          key={sheet}
          title={sheet === "lot" ? "Choisir un lot" : "Choisir une entreprise"}
          allLabel={
            sheet === "lot" ? "Tous les lots" : "Toutes les entreprises"
          }
          options={sheet === "lot" ? facets.lots : facets.contractors}
          totalCount={(sheet === "lot"
            ? facets.lots
            : facets.contractors
          ).reduce((sum, option) => sum + option.count, 0)}
          selectedKey={
            sheet === "lot" ? state.draft.lot : selectedContractorKey
          }
          onSelect={(key) =>
            edit(
              sheet === "lot"
                ? { lot: key }
                : { contractor: key === null ? null : contractorFromKey(key) },
            )
          }
          onClose={() => setSheet(null)}
        />
      ) : null}
    </BackgroundView>
  );
}
