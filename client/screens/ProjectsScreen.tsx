import React, { useState, useMemo, useCallback } from "react";
import {
  View,
  FlatList,
  StyleSheet,
  TextInput,
  RefreshControl,
  Pressable,
  ActivityIndicator,
  Alert,
  Platform,
} from "react-native";
import * as Haptics from "expo-haptics";
import { useQuery } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useBottomTabBarHeight } from "@react-navigation/bottom-tabs";
import { Feather } from "@expo/vector-icons";
import { useNavigation, useFocusEffect } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { ThemedText } from "@/components/ThemedText";
import { BackgroundView } from "@/components/BackgroundView";
import { Card } from "@/components/Card";
import { HeaderTitle } from "@/components/HeaderTitle";
import { useTheme } from "@/hooks/useTheme";
import {
  Colors,
  Spacing,
  BorderRadius,
  Typography,
  BrandColors,
} from "@/constants/theme";
import type { RootStackParamList } from "@/navigation/RootStackNavigator";
import { fetchArchidocProjects, type MappedProject } from "@/lib/archidoc-api";
import { useProjectLock } from "@/hooks/useProjectLock";
import {
  projectDQECache,
  type ProjectDQEResult,
} from "@/lib/project-dqe-cache";
import { savedDQERoute } from "@/lib/dqe-offline-navigation";

type StatusFilter = "active" | "archived" | "all";

const isArchivedStatus = (status: string | null): boolean => {
  const s = status?.toUpperCase() || "";
  return s.includes("ARCHIVED") || s.includes("ARCHIVE");
};

export default function ProjectsScreen() {
  const { theme, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const tabBarHeight = useBottomTabBarHeight();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("active");
  const [savedDQE, setSavedDQE] = useState<ProjectDQEResult[]>([]);
  const [savedOnly, setSavedOnly] = useState(false);
  useFocusEffect(
    useCallback(() => {
      let active = true;
      if (Platform.OS !== "web") {
        void projectDQECache
          .listSaved()
          .then((entries) => {
            if (active) setSavedDQE(entries);
          })
          .catch(() => {
            if (active) setSavedDQE([]);
          });
      }
      return () => {
        active = false;
      };
    }, []),
  );
  const { lockedProject, isLocked, lockProject, unlockProject } =
    useProjectLock();

  const {
    data: projects = [],
    isLoading,
    isError,
    error,
    refetch,
    isRefetching,
  } = useQuery<MappedProject[]>({
    queryKey: ["archidoc-projects"],
    queryFn: fetchArchidocProjects,
  });

  const filteredProjects = useMemo(() => {
    return projects.filter((project) => {
      const matchesSearch =
        project.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        project.clientName?.toLowerCase().includes(searchQuery.toLowerCase());

      if (!matchesSearch) return false;

      const isArchived = isArchivedStatus(project.status);

      if (statusFilter === "active") return !isArchived;
      if (statusFilter === "archived") return isArchived;
      return true;
    });
  }, [projects, searchQuery, statusFilter]);

  const handleToggleLock = useCallback(
    (projectId: string, projectName: string) => {
      const isLockedToThis = lockedProject?.id === projectId;
      if (isLockedToThis) {
        Alert.alert(
          "Unlock Project",
          `Stop locking captures to "${projectName}"?`,
          [
            { text: "Keep Locked", style: "cancel" },
            {
              text: "Unlock",
              onPress: () => {
                unlockProject();
                if (Platform.OS !== "web") {
                  Haptics.notificationAsync(
                    Haptics.NotificationFeedbackType.Success,
                  );
                }
              },
            },
          ],
        );
      } else if (isLocked) {
        Alert.alert(
          "Switch Project",
          `Switch lock from "${lockedProject!.name}" to "${projectName}"?`,
          [
            { text: "Cancel", style: "cancel" },
            {
              text: "Switch",
              onPress: () => {
                lockProject(projectId, projectName);
                if (Platform.OS !== "web") {
                  Haptics.notificationAsync(
                    Haptics.NotificationFeedbackType.Success,
                  );
                }
              },
            },
          ],
        );
      } else {
        lockProject(projectId, projectName);
        if (Platform.OS !== "web") {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        }
      }
    },
    [lockedProject, isLocked, lockProject, unlockProject],
  );

  const renderProject = ({ item }: { item: MappedProject }) => {
    const isLockedToThis = lockedProject?.id === item.id;

    return (
      <Card
        style={styles.projectCard}
        onPress={() =>
          navigation.navigate("ProjectAssetHub", { projectId: item.id })
        }
      >
        <Pressable
          style={[
            styles.projectThumbnail,
            isLockedToThis && styles.projectThumbnailLocked,
          ]}
          onPress={() => handleToggleLock(item.id, item.name)}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Feather
            name={isLockedToThis ? "lock" : "unlock"}
            size={28}
            color={isLockedToThis ? "#FFFFFF" : BrandColors.primary}
          />
        </Pressable>
        <View style={styles.projectInfo}>
          <ThemedText style={styles.projectName}>{item.name}</ThemedText>
          {item.clientName ? (
            <View style={styles.clientChip}>
              <ThemedText
                style={[styles.clientName, { color: BrandColors.info }]}
              >
                {item.clientName}
              </ThemedText>
            </View>
          ) : null}
          {item.location ? (
            <ThemedText
              style={[styles.projectLocation, { color: theme.textTertiary }]}
              numberOfLines={1}
            >
              {item.location}
            </ThemedText>
          ) : null}
          <View
            style={[
              styles.statusBadge,
              { backgroundColor: getStatusColor(item.status) },
            ]}
          >
            <ThemedText style={styles.statusText}>
              {item.status || "Active"}
            </ThemedText>
          </View>
        </View>
        <Feather name="chevron-right" size={24} color={theme.textTertiary} />
      </Card>
    );
  };

  const getStatusColor = (status: string | null) => {
    const s = status?.toUpperCase() || "";
    if (s.includes("PREPARATION") || s.includes("PENDING")) {
      return BrandColors.warning;
    }
    if (s.includes("COMPLETE") || s.includes("FINISHED")) {
      return theme.textTertiary;
    }
    if (s.includes("ACTIVE") || s.includes("PROGRESS")) {
      return BrandColors.success;
    }
    return BrandColors.info;
  };

  return (
    <BackgroundView style={styles.container}>
      <View style={[styles.header, { paddingTop: insets.top + Spacing.sm }]}>
        <HeaderTitle />
        <View
          style={[
            styles.searchContainer,
            { backgroundColor: theme.backgroundSecondary },
          ]}
        >
          <Feather name="search" size={20} color={theme.textTertiary} />
          <TextInput
            style={[styles.searchInput, { color: theme.text }]}
            placeholder={
              savedOnly
                ? "Rechercher un DQE enregistré..."
                : "Search projects..."
            }
            placeholderTextColor={theme.textTertiary}
            value={searchQuery}
            onChangeText={setSearchQuery}
          />
          {searchQuery ? (
            <Pressable onPress={() => setSearchQuery("")}>
              <Feather name="x" size={20} color={theme.textTertiary} />
            </Pressable>
          ) : null}
        </View>
        {!savedOnly ? (
          <View style={styles.filterRow}>
            <Pressable
              style={[
                styles.filterPill,
                { backgroundColor: theme.backgroundSecondary },
                statusFilter === "active" && styles.filterPillActive,
              ]}
              onPress={() => setStatusFilter("active")}
            >
              <ThemedText
                style={[
                  styles.filterPillText,
                  { color: statusFilter === "active" ? "#FFFFFF" : theme.text },
                ]}
              >
                Active
              </ThemedText>
            </Pressable>
            <Pressable
              style={[
                styles.filterPill,
                { backgroundColor: theme.backgroundSecondary },
                statusFilter === "all" && styles.filterPillActive,
              ]}
              onPress={() => setStatusFilter("all")}
            >
              <ThemedText
                style={[
                  styles.filterPillText,
                  { color: statusFilter === "all" ? "#FFFFFF" : theme.text },
                ]}
              >
                All
              </ThemedText>
            </Pressable>
            <Pressable
              style={[
                styles.filterPill,
                { backgroundColor: theme.backgroundSecondary },
                statusFilter === "archived" && styles.filterPillActive,
              ]}
              onPress={() => setStatusFilter("archived")}
            >
              <ThemedText
                style={[
                  styles.filterPillText,
                  {
                    color: statusFilter === "archived" ? "#FFFFFF" : theme.text,
                  },
                ]}
              >
                Archived
              </ThemedText>
            </Pressable>
          </View>
        ) : null}
      </View>

      {Platform.OS !== "web" && (savedOnly || savedDQE.length > 0) ? (
        <Pressable
          accessibilityRole="button"
          style={[
            styles.savedViewButton,
            { backgroundColor: theme.backgroundSecondary },
          ]}
          onPress={() => {
            setSearchQuery("");
            if (savedOnly) {
              setSavedOnly(false);
              void refetch();
            } else {
              setSavedOnly(true);
            }
          }}
        >
          <Feather
            name={savedOnly ? "arrow-left" : "download-cloud"}
            size={20}
            color={theme.text}
          />
          <ThemedText type="link">
            {savedOnly
              ? "Revenir aux projets en ligne"
              : `Ouvrir les DQE enregistrés (${savedDQE.length})`}
          </ThemedText>
        </Pressable>
      ) : null}
      {Platform.OS !== "web" && savedOnly ? (
        <FlatList
          data={savedDQE.filter((entry) =>
            entry.project?.name
              .toLowerCase()
              .includes(searchQuery.toLowerCase()),
          )}
          keyExtractor={(entry) => entry.project!.id}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: tabBarHeight + Spacing.xl },
          ]}
          ListHeaderComponent={
            <View style={{ gap: Spacing.sm, marginBottom: Spacing.md }}>
              <ThemedText type="h3" accessibilityRole="header">
                DQE enregistrés
              </ThemedText>
              <ThemedText>
                Copies sur cet appareil — lecture seule. Données potentiellement
                anciennes.
              </ThemedText>
            </View>
          }
          ListEmptyComponent={
            <ThemedText>
              Aucun DQE enregistré ne correspond à votre recherche.
            </ThemedText>
          }
          renderItem={({ item }) => (
            <Card
              style={styles.projectCard}
              onPress={() =>
                navigation.navigate("DQEBrowser", savedDQERoute(item))
              }
            >
              <View style={styles.projectInfo}>
                <ThemedText type="h3">{item.project!.name}</ThemedText>
                <ThemedText type="small">
                  Dernière récupération :{" "}
                  {new Date(item.cachedAt).toLocaleString("fr-FR")}
                </ThemedText>
                <ThemedText type="link">Consulter le DQE enregistré</ThemedText>
              </View>
            </Card>
          )}
        />
      ) : isLoading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={BrandColors.primary} />
        </View>
      ) : isError ? (
        <View
          style={[styles.emptyContainer, { paddingHorizontal: Spacing.lg }]}
        >
          <Feather name="alert-circle" size={40} color={theme.textSecondary} />
          <ThemedText style={styles.projectName}>
            Unable to load projects
          </ThemedText>
          <ThemedText
            accessibilityRole="alert"
            style={{ color: theme.textSecondary, textAlign: "center" }}
          >
            {error?.message ===
            "ARCHIDOC is taking too long to respond. Please try again."
              ? error.message
              : "The ARCHIDOC project list could not be loaded. Check your connection and try again."}
          </ThemedText>
          <Pressable
            accessibilityRole="button"
            disabled={isRefetching}
            style={[
              styles.syncButton,
              {
                backgroundColor: BrandColors.primary,
                opacity: isRefetching ? 0.6 : 1,
              },
            ]}
            onPress={() => {
              void refetch();
            }}
          >
            <ThemedText style={styles.syncButtonText}>
              {isRefetching ? "Retrying…" : "Retry"}
            </ThemedText>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={filteredProjects}
          renderItem={renderProject}
          keyExtractor={(item) => item.id.toString()}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: tabBarHeight + Spacing.xl + 80 },
          ]}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl refreshing={isRefetching} onRefresh={refetch} />
          }
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              <Feather name="folder" size={64} color={theme.textTertiary} />
              <ThemedText
                style={[styles.emptyText, { color: theme.textSecondary }]}
              >
                No projects found
              </ThemedText>
              <Pressable
                style={[
                  styles.syncButton,
                  { backgroundColor: BrandColors.primary },
                ]}
                onPress={() => refetch()}
              >
                <ThemedText style={styles.syncButtonText}>
                  Sync Projects
                </ThemedText>
              </Pressable>
            </View>
          }
        />
      )}
    </BackgroundView>
  );
}

const styles = StyleSheet.create({
  savedViewButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.sm,
    marginHorizontal: Spacing.lg,
    marginVertical: Spacing.sm,
    padding: Spacing.md,
    borderRadius: BorderRadius.md,
  },
  container: {
    flex: 1,
  },
  header: {
    paddingHorizontal: Spacing.lg,
    paddingBottom: Spacing.xs,
  },
  searchContainer: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderRadius: BorderRadius.md,
    marginTop: Spacing.sm,
    gap: Spacing.sm,
  },
  searchInput: {
    flex: 1,
    ...Typography.body,
    padding: 0,
  },
  filterRow: {
    flexDirection: "row",
    gap: Spacing.sm,
    marginTop: Spacing.md,
  },
  filterPill: {
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.xs,
    borderRadius: BorderRadius.full,
  },
  filterPillActive: {
    backgroundColor: BrandColors.primary,
  },
  filterPillText: {
    ...Typography.bodySmall,
    fontWeight: "500",
  },
  listContent: {
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.md,
  },
  projectCard: {
    flexDirection: "row",
    alignItems: "center",
    padding: Spacing.md,
    marginBottom: Spacing.md,
    gap: Spacing.md,
  },
  projectThumbnail: {
    width: 56,
    height: 56,
    borderRadius: BorderRadius.md,
    backgroundColor: "#EFF6FF",
    alignItems: "center",
    justifyContent: "center",
  },
  projectThumbnailLocked: {
    backgroundColor: BrandColors.accent,
  },
  projectInfo: {
    flex: 1,
  },
  projectName: {
    ...Typography.h3,
    marginBottom: 2,
    color: "#0B2545",
  },
  clientChip: {
    alignSelf: "flex-start",
    borderWidth: 1.5,
    borderColor: BrandColors.info,
    borderRadius: BorderRadius.full,
    paddingHorizontal: Spacing.sm,
    paddingVertical: 2,
    marginBottom: Spacing.xs,
  },
  clientName: {
    ...Typography.bodySmall,
  },
  projectLocation: {
    ...Typography.bodySmall,
    marginBottom: Spacing.xs,
  },
  statusBadge: {
    alignSelf: "flex-start",
    paddingHorizontal: Spacing.sm,
    paddingVertical: 2,
    borderRadius: BorderRadius.full,
  },
  statusText: {
    ...Typography.label,
    color: "#FFFFFF",
    textTransform: "capitalize",
  },
  pressed: {
    opacity: 0.9,
    transform: [{ scale: 0.99 }],
  },
  loadingContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyContainer: {
    alignItems: "center",
    justifyContent: "center",
    paddingTop: Spacing.xl * 3,
    gap: Spacing.md,
  },
  emptyText: {
    ...Typography.body,
  },
  syncButton: {
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
    borderRadius: BorderRadius.md,
    marginTop: Spacing.md,
  },
  syncButtonText: {
    ...Typography.label,
    color: "#FFFFFF",
    fontWeight: "600",
  },
});
