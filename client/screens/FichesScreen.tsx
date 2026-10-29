import React, {
  useCallback,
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
  View,
} from "react-native";
import { useHeaderHeight } from "@react-navigation/elements";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  useNavigation,
  usePreventRemove,
  useRoute,
  type RouteProp,
} from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useQuery } from "@tanstack/react-query";
import { Feather } from "@expo/vector-icons";
import { ThemedText } from "@/components/ThemedText";
import { BackgroundView } from "@/components/BackgroundView";
import { FFButton, FFSelectionSheet } from "@/components/ff/FFControls";
import { FFDetail } from "@/components/ff/FFDetail";
import { FFDiscovery } from "@/components/ff/FFDiscovery";
import { FFResultCard } from "@/components/ff/FFResultCard";
import { styles } from "@/components/ff/ff.styles";
import { useTheme } from "@/hooks/useTheme";
import { fetchFF } from "@/lib/ff-api";
import {
  buildFFFacets,
  ffBrowseReducer,
  ffCategories,
  filterFFItems,
  initialFFState,
  roomFromKey,
  roomKey,
  type FFFilters,
} from "@/lib/ff-filters";
import type { FFCategory, FFItem } from "@/shared/ff";
import type { RootStackParamList } from "@/navigation/RootStackNavigator";

export default function FichesScreen() {
  const { params } = useRoute<RouteProp<RootStackParamList, "FichesScreen">>();
  // A new project gets a new session, including modal state and ephemeral file URLs.
  return <ProjectFiches key={params.projectId} {...params} />;
}
function ProjectFiches({
  projectId,
  projectName,
}: RootStackParamList["FichesScreen"]) {
  const { theme } = useTheme();
  const headerHeight = useHeaderHeight();
  const insets = useSafeAreaInsets();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [state, dispatch] = useReducer(
    ffBrowseReducer,
    projectId,
    initialFFState,
  );
  const [sheet, setSheet] = useState<"category" | "room" | null>(null);
  const [selected, setSelected] = useState<FFItem | null>(null);
  const query = useQuery({
    queryKey: ["ff", projectId],
    queryFn: () => fetchFF(projectId),
    enabled: !!projectId,
    staleTime: 60_000,
    retry: false,
  });
  const items = query.data?.items;
  const filters = state.mode === "results" ? state.applied : state.draft;
  const matches = useMemo(
    () => filterFFItems(items || [], filters),
    [items, filters],
  );
  const facets = useMemo(
    () => buildFFFacets(items || [], state.draft),
    [items, state.draft],
  );
  const backWithin = useCallback(() => {
    if (selected) setSelected(null);
    else dispatch({ type: "modify" });
  }, [selected]);
  usePreventRemove(state.mode === "results", backWithin);
  useLayoutEffect(() => {
    navigation.setOptions({
      headerLeft: () => (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            state.mode === "results"
              ? "Revenir aux filtres F&F"
              : "Revenir au projet"
          }
          onPress={() =>
            state.mode === "results" ? backWithin() : navigation.goBack()
          }
          style={[styles.row, { minHeight: 48, paddingRight: 8 }]}
        >
          <Feather name="chevron-left" size={24} color={theme.primary} />
          <ThemedText type="small">
            {state.mode === "results" ? "Filtres" : "Projet"}
          </ThemedText>
        </Pressable>
      ),
    });
  }, [navigation, state.mode, backWithin, theme.primary]);
  const edit = (change: Partial<FFFilters>) =>
    dispatch({ type: "edit", filters: { ...state.draft, ...change } });
  const roomLabel = (filter: FFFilters) =>
    filter.room
      ? facets.rooms.find((entry) => entry.key === roomKey(filter.room!))
          ?.label ||
        (filter.room.kind === "whole"
          ? "Tout le projet"
          : filter.room.reference)
      : "Toutes les pièces";
  const context = (
    <View style={{ gap: 4 }}>
      <ThemedText style={[styles.eyebrow, { color: theme.primary }]}>
        F&F · LECTURE SEULE
      </ThemedText>
      <ThemedText type="small" style={{ color: theme.textSecondary }}>
        {projectName}
      </ThemedText>
    </View>
  );
  const apply = () => {
    Keyboard.dismiss();
    dispatch({ type: "apply" });
  };
  const chips: { field: keyof FFFilters; label: string }[] = [];
  if (state.applied.search.trim())
    chips.push({
      field: "search",
      label: `Recherche : ${state.applied.search.trim()}`,
    });
  if (state.applied.category)
    chips.push({
      field: "category",
      label: ffCategories[state.applied.category],
    });
  if (state.applied.room)
    chips.push({ field: "room", label: roomLabel(state.applied) });
  const resultHeader = (
    <View style={{ gap: 12, marginBottom: 12 }}>
      {context}
      <ThemedText
        type="h2"
        accessibilityRole="header"
        accessibilityLiveRegion="polite"
      >
        {matches.length} article{matches.length !== 1 ? "s" : ""}
      </ThemedText>
      <View style={styles.chips}>
        {chips.length ? (
          chips.map(({ field, label }) => (
            <Pressable
              key={field}
              accessibilityRole="button"
              accessibilityLabel={`Retirer le filtre ${label}`}
              onPress={() => dispatch({ type: "remove", field })}
              style={[
                styles.chip,
                {
                  borderColor: theme.border,
                  backgroundColor: theme.backgroundDefault,
                },
              ]}
            >
              <ThemedText type="small" style={{ flexShrink: 1 }}>
                {label}
              </ThemedText>
              <Feather name="x" size={18} color={theme.primary} />
            </Pressable>
          ))
        ) : (
          <ThemedText type="small">Tous les articles du projet</ThemedText>
        )}
      </View>
      <View style={styles.chips}>
        <FFButton
          secondary
          label="Modifier les filtres"
          onPress={() => dispatch({ type: "modify" })}
        />
        <FFButton
          secondary
          label="Tout réinitialiser"
          onPress={() => dispatch({ type: "reset" })}
        />
      </View>
    </View>
  );
  let discovery: React.ReactNode;
  if (query.isPending)
    discovery = (
      <View
        accessibilityLabel="Chargement F&F"
        accessibilityRole="progressbar"
        style={styles.state}
      >
        <ThemedText type="h2">Chargement des articles…</ThemedText>
        {[0, 1, 2].map((key) => (
          <View
            key={key}
            style={[styles.skeleton, { backgroundColor: theme.border }]}
          />
        ))}
      </View>
    );
  else if (query.isError)
    discovery = (
      <View style={styles.state}>
        <Feather name="alert-circle" size={32} color={theme.primary} />
        <ThemedText type="h2">F&F indisponible</ThemedText>
        <ThemedText>
          {query.error instanceof Error
            ? query.error.message
            : "Impossible de charger les articles. Vérifiez votre connexion."}
        </ThemedText>
        <FFButton
          label={query.isFetching ? "Nouvelle tentative…" : "Réessayer"}
          disabled={query.isFetching}
          onPress={() => {
            void query.refetch();
          }}
        />
      </View>
    );
  else if (!items?.length)
    discovery = (
      <View style={styles.state}>
        {context}
        <Feather name="layers" size={32} color={theme.primary} />
        <ThemedText type="h2">Aucun article F&F</ThemedText>
        <ThemedText>
          Ce projet ne contient aucun équipement, couleur ou finition.
        </ThemedText>
        <FFButton
          label={query.isFetching ? "Actualisation…" : "Actualiser"}
          disabled={query.isFetching}
          onPress={() => {
            void query.refetch();
          }}
        />
      </View>
    );
  else
    discovery = (
      <>
        {context}
        <FFDiscovery
          filters={state.draft}
          roomLabel={roomLabel(state.draft)}
          count={matches.length}
          total={items.length}
          onEdit={edit}
          onSelectCategory={() => {
            Keyboard.dismiss();
            setSheet("category");
          }}
          onSelectRoom={() => {
            Keyboard.dismiss();
            setSheet("room");
          }}
          onApply={apply}
          onReset={() => dispatch({ type: "reset" })}
          onViewAll={() => {
            Keyboard.dismiss();
            dispatch({ type: "viewAll" });
          }}
        />
      </>
    );
  return (
    <BackgroundView style={styles.page}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={[
          styles.page,
          {
            paddingTop: headerHeight,
            paddingLeft: insets.left,
            paddingRight: insets.right,
          },
        ]}
      >
        {state.mode === "results" &&
        !query.isPending &&
        !query.isError &&
        !!items?.length ? (
          <FlatList
            data={matches}
            keyExtractor={(item) => String(item.id)}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={[
              styles.content,
              { paddingBottom: insets.bottom + 32 },
            ]}
            refreshing={query.isRefetching}
            onRefresh={() => {
              void query.refetch();
            }}
            ListHeaderComponent={resultHeader}
            renderItem={({ item }) => (
              <FFResultCard
                projectId={projectId}
                item={item}
                onPress={() => setSelected(item)}
              />
            )}
            ListEmptyComponent={
              <View style={styles.state}>
                <Feather name="search" size={32} color={theme.primary} />
                <ThemedText type="h2">Aucun résultat</ThemedText>
                <ThemedText>
                  Essayez une autre référence ou élargissez les filtres.
                </ThemedText>
                <FFButton
                  label="Modifier les filtres"
                  onPress={() => dispatch({ type: "modify" })}
                />
                <FFButton
                  secondary
                  label="Tout réinitialiser"
                  onPress={() => dispatch({ type: "reset" })}
                />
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
            {discovery}
          </ScrollView>
        )}
      </KeyboardAvoidingView>
      {sheet ? (
        <FFSelectionSheet
          key={sheet}
          title={
            sheet === "category" ? "Choisir une catégorie" : "Choisir une pièce"
          }
          allLabel={
            sheet === "category" ? "Toutes les catégories" : "Toutes les pièces"
          }
          totalCount={
            sheet === "category" ? facets.categoryTotal : facets.roomTotal
          }
          options={sheet === "category" ? facets.categories : facets.rooms}
          selectedKey={
            sheet === "category"
              ? state.draft.category
              : state.draft.room
                ? roomKey(state.draft.room)
                : null
          }
          onSelect={(key) =>
            edit(
              sheet === "category"
                ? { category: key as FFCategory | null }
                : { room: key === null ? null : roomFromKey(key) },
            )
          }
          onClose={() => setSheet(null)}
        />
      ) : null}
      {selected ? (
        <FFDetail
          key={selected.id}
          item={selected}
          projectId={projectId}
          projectName={projectName}
          onClose={() => setSelected(null)}
        />
      ) : null}
    </BackgroundView>
  );
}
