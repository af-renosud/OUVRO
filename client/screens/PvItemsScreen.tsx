import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  View,
  StyleSheet,
  Pressable,
  SectionList,
  RefreshControl,
  ActivityIndicator,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useNavigation, useRoute, RouteProp } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { Feather } from "@expo/vector-icons";
import { ThemedText } from "@/components/ThemedText";
import { OuvroScreenHeader } from "@/components/OuvroScreenHeader";
import { PvMediaThumb } from "@/components/PvMediaThumb";
import { useTheme } from "@/hooks/useTheme";
import { Spacing, BorderRadius, BrandColors } from "@/constants/theme";
import type { RootStackParamList } from "@/navigation/RootStackNavigator";
import { offlinePvItemsService, resolvePvView } from "@/lib/offline-pv-items";
import { PvItemsApiError } from "@/lib/pv-items-api";
import { offlineSnagService } from "@/lib/offline-snags";
import {
  filterByScope,
  freshnessLabel,
  groupByCompany,
  pendingLocalRows,
  type PendingPvRow,
  type PvItem,
  type PvItemScope,
  type PvItemType,
  type PvItemsEnvelope,
} from "@shared/pv-items";
import {
  SeverityBadge,
  StatusBadge,
  pvLotText,
} from "@/components/PvItemBadges";

type Row =
  | { kind: "item"; item: PvItem }
  | { kind: "pending"; row: PendingPvRow };

function useLocalSnags() {
  const [captures, setCaptures] = useState(() =>
    offlineSnagService.getCaptures(),
  );
  useEffect(
    () =>
      offlineSnagService.subscribe(() =>
        setCaptures(offlineSnagService.getCaptures()),
      ),
    [],
  );
  return captures;
}

export default function PvItemsScreen() {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, "PvItems">>();
  const { projectId, projectName } = route.params;

  const [tab, setTab] = useState<PvItemType>("reserve");
  const [scope, setScope] = useState<PvItemScope>("open");
  const [cached, setCached] = useState<{
    envelope: PvItemsEnvelope;
    cachedAt: string;
  } | null>(null);
  const [error, setError] = useState<PvItemsApiError | null>(null);
  const [refreshing, setRefreshing] = useState(true);
  const [now, setNow] = useState(() => Date.now());
  const localSnags = useLocalSnags();

  // State is only updated from promise callbacks, never synchronously.
  const load = useCallback(
    () =>
      offlinePvItemsService.refresh(projectId).then(
        (entry) => {
          setCached(entry);
          setError(null);
          setNow(Date.now());
          setRefreshing(false);
        },
        (e: unknown) => {
          setError(
            e instanceof PvItemsApiError
              ? e
              : new PvItemsApiError("unavailable", "Erreur inattendue."),
          );
          setNow(Date.now());
          setRefreshing(false);
        },
      ),
    [projectId],
  );
  const refresh = useCallback(() => {
    setRefreshing(true);
    void load();
  }, [load]);

  useEffect(() => {
    let active = true;
    offlinePvItemsService.getCached(projectId).then((entry) => {
      if (active && entry) setCached((c) => c ?? entry);
    });
    void load();
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [projectId, load]);

  const view = resolvePvView(cached, error);

  const items = useMemo(
    () => (view.kind === "data" ? view.envelope.items : []),
    [view],
  );
  const inScope = useMemo(() => filterByScope(items, scope), [items, scope]);
  const counts = {
    reserve: inScope.filter((i) => i.type === "reserve").length,
    defaut: inScope.filter((i) => i.type === "defaut").length,
  };
  const pending = useMemo(
    () =>
      pendingLocalRows(
        items,
        localSnags.map((c) => ({
          localId: c.localId,
          projectId: c.projectId,
          syncState: c.syncState,
          type: c.type,
          title: c.title,
          location: c.location ?? null,
          contractorName: c.contractorName ?? null,
          severity: c.severity ?? null,
          mediaCount: c.media.length,
          createdAt: c.createdAt,
        })),
        projectId,
      ).filter((r) => r.type === tab),
    [items, localSnags, projectId, tab],
  );

  const sections = useMemo(() => {
    const result: { title: string; data: Row[] }[] = [];
    if (pending.length)
      result.push({
        title: "En attente d’envoi",
        data: pending.map((row) => ({ kind: "pending" as const, row })),
      });
    for (const g of groupByCompany(inScope.filter((i) => i.type === tab)))
      result.push({
        title: `${g.company} (${g.items.length})`,
        data: g.items.map((item) => ({ kind: "item" as const, item })),
      });
    return result;
  }, [pending, inScope, tab]);

  const emptyText =
    tab === "reserve"
      ? scope === "open"
        ? "Aucune réserve ouverte"
        : "Aucune réserve"
      : scope === "open"
        ? "Aucun défaut ouvert"
        : "Aucun défaut";

  const renderItem = ({ item: row }: { item: Row }) => {
    if (row.kind === "pending") {
      const p = row.row;
      return (
        <View
          style={[
            styles.card,
            {
              backgroundColor: theme.backgroundDefault,
              borderColor: theme.border,
            },
          ]}
        >
          <View style={styles.cardTop}>
            <ThemedText style={styles.cardTitle} numberOfLines={2}>
              {p.title || "Sans titre"}
            </ThemedText>
            <View
              style={[styles.badge, { backgroundColor: BrandColors.warning }]}
            >
              <Feather name="upload-cloud" size={12} color="#FFFFFF" />
              <ThemedText style={styles.badgeText}>
                En attente d’envoi
              </ThemedText>
            </View>
          </View>
          <ThemedText style={[styles.meta, { color: theme.textSecondary }]}>
            {[p.location, p.contractorName || "Non assigné"]
              .filter(Boolean)
              .join(" · ")}
          </ThemedText>
          {p.severity ? <SeverityBadge severity={p.severity} /> : null}
        </View>
      );
    }
    const i = row.item;
    return (
      <Pressable
        testID={`pv-item-${i.id}`}
        accessibilityRole="button"
        onPress={() =>
          navigation.navigate("PvItemDetail", {
            projectId,
            projectName,
            item: i,
          })
        }
        style={({ pressed }) => [
          styles.card,
          {
            backgroundColor: theme.backgroundDefault,
            borderColor: theme.border,
          },
          pressed && { opacity: 0.85 },
        ]}
      >
        <View style={styles.cardTop}>
          <ThemedText style={styles.cardTitle} numberOfLines={2}>
            {i.title || "Sans titre"}
          </ThemedText>
          <StatusBadge status={i.status} group={i.statusGroup} />
        </View>
        <ThemedText style={[styles.meta, { color: theme.textSecondary }]}>
          {[i.location, pvLotText(i), i.contractorName || "Non assigné"]
            .filter(Boolean)
            .join(" · ")}
        </ThemedText>
        <View style={styles.cardBottom}>
          {i.severity ? <SeverityBadge severity={i.severity} /> : <View />}
          {i.media.length ? (
            <View style={styles.thumbs}>
              {i.media.slice(0, 3).map((m) => (
                <PvMediaThumb
                  key={m.index}
                  projectId={projectId}
                  itemId={i.id}
                  media={m}
                  size={40}
                />
              ))}
              {i.media.length > 3 ? (
                <ThemedText
                  style={[styles.more, { color: theme.textTertiary }]}
                >
                  +{i.media.length - 3}
                </ThemedText>
              ) : null}
            </View>
          ) : null}
        </View>
      </Pressable>
    );
  };

  const banner =
    view.kind === "data" ? (
      <View
        testID="pv-freshness"
        style={[
          styles.banner,
          {
            backgroundColor: view.stale
              ? `${BrandColors.warning}22`
              : theme.backgroundSecondary,
          },
        ]}
      >
        <Feather
          name={view.stale ? "wifi-off" : "clock"}
          size={14}
          color={view.stale ? BrandColors.warning : theme.textTertiary}
        />
        <ThemedText
          style={[
            styles.bannerText,
            { color: view.stale ? BrandColors.warning : theme.textTertiary },
          ]}
        >
          {freshnessLabel(view.cachedAt, now)}
          {view.stale ? " — données peut-être obsolètes" : ""}
        </ThemedText>
      </View>
    ) : null;

  return (
    <View style={[styles.container, { backgroundColor: theme.backgroundRoot }]}>
      <OuvroScreenHeader
        onBack={() => navigation.goBack()}
        projectId={projectId}
        projectName={projectName}
      />
      <View style={styles.headerBlock}>
        <ThemedText style={styles.heading}>Réserves & défauts</ThemedText>
        <View style={[styles.tabs, { borderColor: theme.border }]}>
          {(["reserve", "defaut"] as const).map((t) => (
            <Pressable
              key={t}
              testID={`pv-tab-${t}`}
              accessibilityRole="tab"
              accessibilityState={{ selected: tab === t }}
              onPress={() => setTab(t)}
              style={[
                styles.tab,
                tab === t && { backgroundColor: BrandColors.primary },
              ]}
            >
              <ThemedText
                style={[
                  styles.tabText,
                  { color: tab === t ? "#FFFFFF" : theme.text },
                ]}
              >
                {t === "reserve" ? "Réserves" : "Défauts"}
                {view.kind === "data" ? ` (${counts[t]})` : ""}
              </ThemedText>
            </Pressable>
          ))}
        </View>
        <View style={styles.scopeRow}>
          {(["open", "all"] as const).map((s) => (
            <Pressable
              key={s}
              testID={`pv-scope-${s}`}
              accessibilityRole="button"
              accessibilityState={{ selected: scope === s }}
              onPress={() => setScope(s)}
              style={[
                styles.chip,
                {
                  borderColor: scope === s ? BrandColors.accent : theme.border,
                },
                scope === s && { backgroundColor: `${BrandColors.accent}22` },
              ]}
            >
              <ThemedText style={styles.chipText}>
                {s === "open" ? "Ouverts" : "Tous"}
              </ThemedText>
            </Pressable>
          ))}
        </View>
        {banner}
      </View>

      {view.kind === "loading" ? (
        <View style={styles.center}>
          <ActivityIndicator color={BrandColors.accent} />
        </View>
      ) : view.kind === "error" ? (
        <View style={styles.center} testID="pv-error">
          <Feather
            name={
              view.error.kind === "notDeployed"
                ? "clock"
                : view.error.kind === "notFound"
                  ? "help-circle"
                  : "alert-circle"
            }
            size={40}
            color={theme.textTertiary}
          />
          <ThemedText
            style={[styles.centerText, { color: theme.textSecondary }]}
          >
            {view.error.message}
          </ThemedText>
          {view.error.kind === "unavailable" ? (
            <Pressable
              testID="pv-retry"
              accessibilityRole="button"
              onPress={refresh}
              disabled={refreshing}
              style={[styles.retry, refreshing && { opacity: 0.5 }]}
            >
              {refreshing ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <ThemedText style={styles.retryText}>Réessayer</ThemedText>
              )}
            </Pressable>
          ) : null}
        </View>
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(r) =>
            r.kind === "item" ? `i-${r.item.id}` : `p-${r.row.localId}`
          }
          renderItem={renderItem}
          renderSectionHeader={({ section }) => (
            <ThemedText
              style={[
                styles.sectionHeader,
                {
                  color: theme.textSecondary,
                  backgroundColor: theme.backgroundRoot,
                },
              ]}
            >
              {section.title}
            </ThemedText>
          )}
          stickySectionHeadersEnabled
          initialNumToRender={8}
          windowSize={5}
          contentContainerStyle={{
            padding: Spacing.lg,
            paddingTop: Spacing.sm,
            paddingBottom: insets.bottom + Spacing.xl,
            gap: Spacing.sm,
          }}
          ListEmptyComponent={
            <ThemedText
              testID="pv-empty"
              style={[styles.centerText, { color: theme.textTertiary }]}
            >
              {emptyText}
            </ThemedText>
          }
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={refresh} />
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  headerBlock: {
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.md,
    gap: Spacing.sm,
  },
  heading: { fontSize: 22, fontWeight: "700" },
  tabs: {
    flexDirection: "row",
    borderWidth: 1,
    borderRadius: BorderRadius.md,
    overflow: "hidden",
  },
  tab: {
    flex: 1,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  tabText: { fontSize: 15, fontWeight: "600" },
  scopeRow: { flexDirection: "row", gap: Spacing.sm },
  chip: {
    borderWidth: 1,
    borderRadius: BorderRadius.full,
    paddingHorizontal: Spacing.md,
    minHeight: 36,
    justifyContent: "center",
  },
  chipText: { fontSize: 14, fontWeight: "600" },
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.xs,
    paddingHorizontal: Spacing.sm,
    paddingVertical: 6,
    borderRadius: BorderRadius.sm,
  },
  bannerText: { fontSize: 13 },
  sectionHeader: {
    fontSize: 13,
    fontWeight: "700",
    textTransform: "uppercase",
    paddingVertical: Spacing.xs,
  },
  card: {
    borderWidth: 1,
    borderRadius: BorderRadius.md,
    padding: Spacing.md,
    gap: 6,
  },
  cardTop: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: Spacing.sm,
  },
  cardTitle: { flex: 1, fontSize: 16, fontWeight: "600" },
  cardBottom: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  meta: { fontSize: 13 },
  thumbs: { flexDirection: "row", alignItems: "center", gap: 4 },
  more: { fontSize: 12, marginLeft: 2 },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: BorderRadius.full,
  },
  badgeText: { color: "#FFFFFF", fontSize: 12, fontWeight: "600" },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: Spacing.xl,
    gap: Spacing.md,
  },
  centerText: { fontSize: 15, textAlign: "center", marginTop: Spacing.lg },
  retry: {
    minHeight: 48,
    paddingHorizontal: Spacing.xl,
    borderRadius: BorderRadius.md,
    backgroundColor: BrandColors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  retryText: { color: "#FFFFFF", fontWeight: "700" },
});
