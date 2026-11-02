import React, { useCallback, useState } from "react";
import {
  View,
  StyleSheet,
  Pressable,
  FlatList,
  SectionList,
  ScrollView,
  ActivityIndicator,
  Alert,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useQuery } from "@tanstack/react-query";
import { Feather } from "@expo/vector-icons";
import { ThemedText } from "@/components/ThemedText";
import { useTheme } from "@/hooks/useTheme";
import {
  Spacing,
  BorderRadius,
  Typography,
  BrandColors,
} from "@/constants/theme";
import {
  fetchProjectFiles,
  fetchProjectDocuments,
  fetchProjectPlans,
  getFileDownloadUrl,
  getFileIcon,
  formatFileSize,
  getCategoryLabel,
  type ProjectFile,
  type FileCategory,
} from "@/lib/archidoc-api";
import type { PlanCategory } from "@/lib/archidoc-types";
import type { RootStackParamList } from "@/navigation/RootStackNavigator";
import { groupPlans } from "@/lib/plan-categories";
import {
  groupDocuments,
  documentViewerMetadata,
  type DocumentSection,
} from "@/lib/document-sections";

export type ProjectFileBrowserProps = {
  projectId: string;
  category?: FileCategory | null;
  variant?: "simple" | "detailed";
  emptyIcon?: React.ComponentProps<typeof Feather>["name"];
  emptyTitle?: string;
  emptyText?: string;
  loadingText?: string;
  retryText?: string;
  style?: ViewStyle;
};

export function ProjectFileBrowser({
  projectId,
  category,
  variant = "simple",
  emptyIcon = "folder",
  emptyTitle = "Aucun fichier",
  emptyText = "Ce projet n'a pas encore de fichiers.",
  loadingText = "Chargement...",
  retryText = "Réessayer",
  style,
}: ProjectFileBrowserProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [loadingFileId, setLoadingFileId] = useState<string | null>(null);
  const [selectedPlanGroup, setSelectedPlanGroup] = useState<string | null>(
    null,
  );

  const { data, isLoading, isFetching, error, refetch } = useQuery<{
    files: ProjectFile[];
    categories: PlanCategory[];
    documentSections?: DocumentSection[];
    fromCache: boolean;
    persisted: boolean;
  }>({
    queryKey: ["/api/archive/files/browser", projectId, category ?? null],
    queryFn: async () =>
      category === "plans"
        ? fetchProjectPlans(projectId)
        : category === "general"
          ? fetchProjectDocuments(projectId)
          : {
              files: await fetchProjectFiles(projectId, category ?? undefined),
              categories: [],
              fromCache: false,
              persisted: true,
            },
    staleTime: 1000 * 60 * 5,
    networkMode: "always",
  });
  const files = data?.files ?? [];

  useFocusEffect(
    useCallback(() => {
      if (category === "plans" || category === "general") void refetch();
    }, [category, refetch]),
  );

  const handleFilePress = async (file: ProjectFile) => {
    try {
      if (variant === "detailed") setLoadingFileId(file.objectId);
      const response = await getFileDownloadUrl(file.objectId);
      const projectFile = file.projectId ? file : { ...file, projectId };
      const fileForViewer =
        category === "general"
          ? documentViewerMetadata(projectFile, response.file)
          : projectFile;
      navigation.navigate("FileViewer", {
        file: fileForViewer,
        signedUrl: response.file.freshUrl,
      });
    } catch (err) {
      console.error("Failed to get file URL:", err);
      Alert.alert(
        "Erreur",
        "Impossible d'ouvrir ce fichier. Vérifiez votre connexion et réessayez.",
      );
    } finally {
      if (variant === "detailed") setLoadingFileId(null);
    }
  };

  const renderSimpleItem = ({ item }: { item: ProjectFile }) => (
    <Pressable
      style={[styles.fileItem, { backgroundColor: theme.backgroundSecondary }]}
      onPress={() => handleFilePress(item)}
    >
      <View
        style={[
          styles.simpleFileIcon,
          { backgroundColor: theme.backgroundTertiary },
        ]}
      >
        <Feather
          name={getFileIcon(item.contentType)}
          size={20}
          color={BrandColors.primary}
        />
      </View>
      <View style={styles.fileInfo}>
        <ThemedText
          style={[styles.fileName, { color: theme.text }]}
          numberOfLines={2}
        >
          {item.originalName}
        </ThemedText>
        <ThemedText
          style={[styles.fileSubtext, { color: theme.textSecondary }]}
        >
          {formatFileSize(item.size)}
        </ThemedText>
      </View>
      <Feather name="download" size={18} color={theme.textSecondary} />
    </Pressable>
  );

  const renderDetailedItem = ({ item }: { item: ProjectFile }) => {
    const isLoadingThis = loadingFileId === item.objectId;
    const dateStr = new Date(item.createdAt).toLocaleDateString();
    return (
      <Pressable
        style={[
          styles.fileItem,
          { backgroundColor: theme.backgroundSecondary },
        ]}
        onPress={() => handleFilePress(item)}
        disabled={isLoadingThis}
      >
        <View
          style={[
            styles.detailedFileIcon,
            { backgroundColor: theme.backgroundTertiary },
          ]}
        >
          {isLoadingThis ? (
            <ActivityIndicator size="small" color={BrandColors.primary} />
          ) : (
            <Feather
              name={getFileIcon(item.contentType)}
              size={24}
              color={BrandColors.primary}
            />
          )}
        </View>
        <View style={styles.fileInfo}>
          <ThemedText
            style={[styles.fileNameBold, { color: theme.text }]}
            numberOfLines={2}
          >
            {item.originalName}
          </ThemedText>
          <ThemedText
            style={[styles.fileSubtext, { color: theme.textSecondary }]}
          >
            {formatFileSize(item.size)} • {dateStr}
          </ThemedText>
        </View>
        <View
          style={[
            styles.categoryBadge,
            { backgroundColor: theme.backgroundTertiary },
          ]}
        >
          <ThemedText
            style={[styles.categoryBadgeText, { color: theme.textSecondary }]}
          >
            {getCategoryLabel(item.category)}
          </ThemedText>
        </View>
        <Feather name="chevron-right" size={20} color={theme.textTertiary} />
      </Pressable>
    );
  };

  const renderEmptyState = () => (
    <View style={styles.emptyContainer}>
      <Feather name={emptyIcon} size={48} color={theme.textTertiary} />
      <ThemedText style={[styles.emptyTitle, { color: theme.text }]}>
        {emptyTitle}
      </ThemedText>
      <ThemedText style={[styles.emptyText, { color: theme.textSecondary }]}>
        {emptyText}
      </ThemedText>
    </View>
  );

  if (error) {
    return (
      <View style={[styles.errorContainer, style]}>
        <Feather name="alert-circle" size={48} color={theme.textTertiary} />
        <ThemedText style={[styles.errorText, { color: theme.textSecondary }]}>
          {(error as Error).message || "Erreur de chargement"}
        </ThemedText>
        <Pressable
          style={[styles.retryButton, { backgroundColor: BrandColors.primary }]}
          onPress={() => refetch()}
        >
          <ThemedText style={styles.retryText}>{retryText}</ThemedText>
        </Pressable>
      </View>
    );
  }

  if (isLoading) {
    return (
      <View style={[styles.loadingContainer, style]}>
        <ActivityIndicator size="large" color={BrandColors.primary} />
        <ThemedText
          style={[styles.loadingText, { color: theme.textSecondary }]}
        >
          {loadingText}
        </ThemedText>
      </View>
    );
  }

  if (category === "plans") {
    const sections = groupPlans(
      data ?? { files: [], categories: [] },
      projectId,
    );
    // Category keys include project identity. Deleted/reassigned groups fall back to All.
    const activeGroup = sections.some(
      (section) => section.key === selectedPlanGroup,
    )
      ? selectedPlanGroup
      : null;
    return (
      <SectionList
        style={style}
        sections={
          activeGroup
            ? sections.filter((section) => section.key === activeGroup)
            : sections
        }
        keyExtractor={(item) => item.objectId}
        renderItem={
          variant === "detailed" ? renderDetailedItem : renderSimpleItem
        }
        renderSectionHeader={({ section }) => (
          <View style={styles.sectionHeader}>
            <View
              style={[
                styles.sectionBand,
                {
                  backgroundColor: theme.backgroundTertiary,
                  borderColor: theme.border,
                  borderLeftColor: theme.primary,
                },
              ]}
            >
              <ThemedText
                accessibilityRole="header"
                style={[styles.sectionTitle, { color: theme.text }]}
              >
                {section.title}
                <ThemedText
                  style={[styles.sectionCount, { color: theme.textSecondary }]}
                >
                  {` (${section.data.length})`}
                </ThemedText>
              </ThemedText>
            </View>
          </View>
        )}
        stickySectionHeadersEnabled={false}
        refreshing={isFetching}
        onRefresh={() => {
          void refetch();
        }}
        ListHeaderComponent={
          <View>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.planFilters}
            >
              {[
                { key: null, title: "All", count: files.length },
                ...sections.map((section) => ({
                  key: section.key,
                  title: section.title,
                  count: section.data.length,
                })),
              ].map((filter) => (
                <Pressable
                  key={filter.key ?? "all"}
                  accessibilityRole="button"
                  accessibilityState={{ selected: activeGroup === filter.key }}
                  onPress={() => setSelectedPlanGroup(filter.key)}
                  style={[
                    styles.planFilter,
                    {
                      backgroundColor:
                        activeGroup === filter.key
                          ? BrandColors.primary
                          : theme.backgroundSecondary,
                    },
                  ]}
                >
                  <ThemedText
                    style={{
                      color:
                        activeGroup === filter.key ? "#FFFFFF" : theme.text,
                    }}
                  >
                    {filter.title} ({filter.count})
                  </ThemedText>
                </Pressable>
              ))}
            </ScrollView>
            {data?.fromCache || data?.persisted === false ? (
              <ThemedText
                style={[styles.cacheNotice, { color: theme.textSecondary }]}
              >
                {data.fromCache
                  ? "Liste enregistrée — actualisation indisponible. L’ouverture des plans nécessite une connexion."
                  : "Liste à jour, mais impossible de l’enregistrer pour une consultation hors connexion."}
              </ThemedText>
            ) : null}
          </View>
        }
        contentContainerStyle={[
          styles.listContent,
          { paddingBottom: insets.bottom + Spacing.xl, flexGrow: 1 },
        ]}
        ListEmptyComponent={renderEmptyState}
        ItemSeparatorComponent={() => <View style={styles.separator} />}
      />
    );
  }

  const documentCacheNotice =
    category === "general" && (data?.fromCache || data?.persisted === false) ? (
      <ThemedText style={[styles.cacheNotice, { color: theme.textSecondary }]}>
        {data.fromCache
          ? "Liste enregistrée — actualisation indisponible. L’ouverture des documents nécessite une connexion."
          : "Liste à jour, mais impossible de l’enregistrer pour une consultation hors connexion."}
      </ThemedText>
    ) : null;

  if (
    category === "general" &&
    data &&
    "documentSections" in data &&
    data.documentSections !== undefined
  ) {
    const sections = groupDocuments(data, projectId);
    return (
      <SectionList
        style={style}
        sections={sections}
        keyExtractor={(item) => item.objectId}
        renderItem={
          variant === "detailed" ? renderDetailedItem : renderSimpleItem
        }
        renderSectionHeader={({ section }) => (
          <View style={styles.sectionHeader}>
            <View
              style={[
                styles.sectionBand,
                {
                  backgroundColor: theme.backgroundTertiary,
                  borderColor: theme.border,
                  borderLeftColor: theme.primary,
                },
              ]}
            >
              <ThemedText
                accessibilityRole="header"
                style={[styles.sectionTitle, { color: theme.text }]}
              >
                {section.sectionTitle}
              </ThemedText>
            </View>
            <ThemedText
              accessibilityRole="header"
              style={[styles.subsectionTitle, { color: theme.text }]}
            >
              {section.title}
              <ThemedText
                style={[styles.sectionCount, { color: theme.textSecondary }]}
              >
                {` (${section.data.length})`}
              </ThemedText>
            </ThemedText>
          </View>
        )}
        stickySectionHeadersEnabled={false}
        refreshing={isFetching}
        onRefresh={() => {
          void refetch();
        }}
        ListHeaderComponent={documentCacheNotice}
        contentContainerStyle={[
          styles.listContent,
          { paddingBottom: insets.bottom + Spacing.xl, flexGrow: 1 },
        ]}
        ListEmptyComponent={renderEmptyState}
        ItemSeparatorComponent={() => <View style={styles.separator} />}
      />
    );
  }

  return (
    <FlatList
      style={style}
      data={files}
      keyExtractor={(item) => item.objectId}
      renderItem={
        variant === "detailed" ? renderDetailedItem : renderSimpleItem
      }
      refreshing={category === "general" && isFetching}
      onRefresh={
        category === "general"
          ? () => {
              void refetch();
            }
          : undefined
      }
      ListHeaderComponent={documentCacheNotice}
      contentContainerStyle={[
        styles.listContent,
        { paddingBottom: insets.bottom + Spacing.xl },
      ]}
      ListEmptyComponent={renderEmptyState}
      ItemSeparatorComponent={() => <View style={styles.separator} />}
    />
  );
}

const styles = StyleSheet.create({
  planFilters: {
    gap: Spacing.sm,
    paddingVertical: Spacing.sm,
  },
  planFilter: {
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderRadius: BorderRadius.full,
    minHeight: 44,
    justifyContent: "center",
  },
  sectionHeader: {
    marginTop: Spacing.lg,
    marginBottom: Spacing.sm,
  },
  sectionBand: {
    borderWidth: StyleSheet.hairlineWidth,
    borderLeftWidth: 3,
    borderRadius: BorderRadius.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  sectionTitle: {
    ...Typography.bodyBold,
    fontWeight: "700",
    flexShrink: 1,
  },
  sectionCount: {
    ...Typography.caption,
  },
  subsectionTitle: {
    ...Typography.bodySmall,
    fontWeight: "600",
    marginTop: Spacing.sm,
    marginLeft: 12,
    flexShrink: 1,
  },
  cacheNotice: {
    ...Typography.bodySmall,
    paddingVertical: Spacing.sm,
  },
  fileItem: {
    flexDirection: "row",
    alignItems: "center",
    padding: Spacing.md,
    borderRadius: BorderRadius.md,
    gap: Spacing.md,
  },
  simpleFileIcon: {
    width: 40,
    height: 40,
    borderRadius: BorderRadius.sm,
    justifyContent: "center",
    alignItems: "center",
  },
  detailedFileIcon: {
    width: 48,
    height: 48,
    borderRadius: BorderRadius.md,
    justifyContent: "center",
    alignItems: "center",
  },
  fileInfo: {
    flex: 1,
    minWidth: 0,
  },
  fileName: {
    ...Typography.body,
    marginBottom: 2,
  },
  fileNameBold: {
    ...Typography.bodyBold,
    marginBottom: 2,
  },
  fileSubtext: {
    ...Typography.caption,
  },
  categoryBadge: {
    paddingHorizontal: Spacing.sm,
    paddingVertical: Spacing.xs,
    borderRadius: BorderRadius.sm,
  },
  categoryBadgeText: {
    ...Typography.caption,
    fontSize: 10,
    textTransform: "uppercase",
  },
  separator: {
    height: Spacing.sm,
  },
  listContent: {
    paddingHorizontal: Spacing.lg,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    gap: Spacing.md,
  },
  loadingText: {
    ...Typography.body,
  },
  emptyContainer: {
    alignItems: "center",
    justifyContent: "center",
    paddingTop: Spacing.xl * 2,
    paddingHorizontal: Spacing.xl,
    gap: Spacing.md,
  },
  emptyTitle: {
    ...Typography.h3,
    textAlign: "center",
  },
  emptyText: {
    ...Typography.body,
    textAlign: "center",
  },
  errorContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    gap: Spacing.md,
    padding: Spacing.xl,
  },
  errorText: {
    ...Typography.body,
    textAlign: "center",
  },
  retryButton: {
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
    borderRadius: BorderRadius.md,
    marginTop: Spacing.md,
  },
  retryText: {
    ...Typography.bodyBold,
    color: "#FFFFFF",
  },
});
