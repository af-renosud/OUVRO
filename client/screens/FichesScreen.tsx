import React, { useState } from "react";
import {
  View,
  StyleSheet,
  Pressable,
  FlatList,
  Alert,
  ActivityIndicator,
} from "react-native";
import { useHeaderHeight } from "@react-navigation/elements";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  useNavigation,
  useRoute,
  type RouteProp,
} from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useQuery } from "@tanstack/react-query";
import { Feather } from "@expo/vector-icons";
import type { FeatherIconName } from "@/lib/types";
import { ThemedText } from "@/components/ThemedText";
import { BackgroundView } from "@/components/BackgroundView";
import { useTheme } from "@/hooks/useTheme";
import {
  Spacing,
  BorderRadius,
  Typography,
  BrandColors,
} from "@/constants/theme";
import {
  fetchFicheFiles,
  getFileDownloadUrl,
  getCategoryLabel,
  type ProjectFile,
} from "@/lib/archidoc-api";
import type { RootStackParamList } from "@/navigation/RootStackNavigator";

type FichesScreenRouteProp = RouteProp<RootStackParamList, "FichesScreen">;

export default function FichesScreen() {
  const { theme } = useTheme();
  const headerHeight = useHeaderHeight();
  const insets = useSafeAreaInsets();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<FichesScreenRouteProp>();
  const { projectId, projectName } = route.params;
  const [loadingObjectId, setLoadingObjectId] = useState<string | null>(null);

  const {
    data: fiches = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery<ProjectFile[]>({
    queryKey: ["fiche-files", projectId],
    queryFn: () => fetchFicheFiles(projectId),
    enabled: !!projectId,
  });

  const isImageFile = (fileName: string): boolean => {
    const ext = fileName.toLowerCase().split(".").pop();
    return ["jpg", "jpeg", "png", "gif", "webp"].includes(ext || "");
  };

  const handleFichePress = async (file: ProjectFile) => {
    try {
      setLoadingObjectId(file.objectId);
      const response = await getFileDownloadUrl(file.objectId);
      const freshUrl = response?.file?.freshUrl;
      if (!freshUrl) {
        throw new Error("missing freshUrl");
      }
      navigation.navigate("FileViewer", {
        file,
        signedUrl: freshUrl,
      });
    } catch (err) {
      const message =
        err instanceof Error &&
        err.message &&
        err.message !== "missing freshUrl"
          ? err.message
          : "Impossible d'ouvrir le fichier. Vérifiez votre connexion et réessayez.";
      Alert.alert("Erreur", message);
    } finally {
      setLoadingObjectId(null);
    }
  };

  const getFileExtension = (fileName: string): string => {
    const parts = fileName.split(".");
    return parts.length > 1 ? parts[parts.length - 1].toUpperCase() : "FILE";
  };

  const getFileIconByExtension = (fileName: string): FeatherIconName => {
    const ext = fileName.toLowerCase().split(".").pop();
    if (ext === "pdf") return "file-text";
    if (["jpg", "jpeg", "png", "gif", "webp"].includes(ext || ""))
      return "image";
    if (["doc", "docx"].includes(ext || "")) return "file-text";
    if (["xls", "xlsx"].includes(ext || "")) return "grid";
    return "file";
  };

  const renderFicheItem = ({ item }: { item: ProjectFile }) => {
    const fileName = item.originalName || item.objectName;
    const isFileLoading = loadingObjectId === item.objectId;
    const isImage = isImageFile(fileName);

    return (
      <Pressable
        style={[
          styles.ficheItem,
          { backgroundColor: theme.backgroundSecondary },
        ]}
        onPress={() => handleFichePress(item)}
        disabled={isFileLoading}
      >
        <View
          style={[
            styles.ficheIcon,
            { backgroundColor: theme.backgroundTertiary },
          ]}
        >
          {isFileLoading ? (
            <ActivityIndicator size="small" color={BrandColors.primary} />
          ) : (
            <Feather
              name={getFileIconByExtension(fileName)}
              size={20}
              color={BrandColors.primary}
            />
          )}
        </View>
        <View style={styles.ficheInfo}>
          <ThemedText
            style={[styles.ficheName, { color: theme.text }]}
            numberOfLines={1}
          >
            {fileName}
          </ThemedText>
          <ThemedText
            style={[styles.ficheSource, { color: theme.textSecondary }]}
            numberOfLines={1}
          >
            {getCategoryLabel(item.category)}
          </ThemedText>
        </View>
        {isImage ? (
          <View
            style={[
              styles.annotationBadge,
              { backgroundColor: BrandColors.primary },
            ]}
          >
            <Feather name="edit-2" size={12} color="#FFFFFF" />
          </View>
        ) : null}
        <View
          style={[
            styles.fileTypeBadge,
            { backgroundColor: `${BrandColors.primary}15` },
          ]}
        >
          <ThemedText
            style={[styles.fileTypeText, { color: BrandColors.primary }]}
          >
            {getFileExtension(fileName)}
          </ThemedText>
        </View>
      </Pressable>
    );
  };

  const renderEmptyState = () => {
    if (isLoading) {
      return (
        <View style={styles.emptyContainer}>
          <ActivityIndicator size="large" color={BrandColors.primary} />
          <ThemedText
            style={[styles.emptyText, { color: theme.textSecondary }]}
          >
            Chargement des fiches…
          </ThemedText>
        </View>
      );
    }
    if (isError) {
      return (
        <View style={styles.emptyContainer}>
          <Feather name="alert-triangle" size={48} color={theme.textTertiary} />
          <ThemedText style={[styles.emptyTitle, { color: theme.text }]}>
            Impossible de charger les fiches
          </ThemedText>
          <ThemedText
            style={[styles.emptyText, { color: theme.textSecondary }]}
          >
            {error instanceof Error && error.message
              ? error.message
              : "Une erreur est survenue. Vérifiez votre connexion."}
          </ThemedText>
          <Pressable
            style={[
              styles.retryButton,
              { backgroundColor: BrandColors.primary },
            ]}
            onPress={() => refetch()}
          >
            <ThemedText style={styles.retryText}>Réessayer</ThemedText>
          </Pressable>
        </View>
      );
    }
    return (
      <View style={styles.emptyContainer}>
        <Feather name="paperclip" size={48} color={theme.textTertiary} />
        <ThemedText style={[styles.emptyTitle, { color: theme.text }]}>
          Aucune fiche technique
        </ThemedText>
        <ThemedText style={[styles.emptyText, { color: theme.textSecondary }]}>
          Aucune fiche technique n&apos;a encore été archivée pour ce projet.
        </ThemedText>
      </View>
    );
  };

  return (
    <BackgroundView style={styles.container}>
      <View style={[styles.content, { paddingTop: headerHeight + Spacing.lg }]}>
        <View style={styles.titleContainer}>
          <ThemedText style={[styles.title, { color: theme.text }]}>
            Fiches Techniques
          </ThemedText>
          <ThemedText style={[styles.subtitle, { color: theme.textSecondary }]}>
            {projectName}
            {!isLoading && !isError
              ? ` - ${fiches.length} fiche${fiches.length !== 1 ? "s" : ""}`
              : ""}
          </ThemedText>
        </View>

        <FlatList
          data={fiches}
          keyExtractor={(item) => item.objectId}
          renderItem={renderFicheItem}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: insets.bottom + Spacing.xl },
          ]}
          ListEmptyComponent={renderEmptyState}
          ItemSeparatorComponent={() => <View style={styles.separator} />}
        />
      </View>
    </BackgroundView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    flex: 1,
  },
  titleContainer: {
    paddingHorizontal: Spacing.lg,
    paddingBottom: Spacing.lg,
  },
  title: {
    ...Typography.h2,
    marginBottom: Spacing.xs,
  },
  subtitle: {
    ...Typography.bodySmall,
  },
  listContent: {
    paddingHorizontal: Spacing.lg,
  },
  ficheItem: {
    flexDirection: "row",
    alignItems: "center",
    padding: Spacing.md,
    borderRadius: BorderRadius.md,
    gap: Spacing.md,
  },
  ficheIcon: {
    width: 40,
    height: 40,
    borderRadius: BorderRadius.sm,
    justifyContent: "center",
    alignItems: "center",
  },
  ficheInfo: {
    flex: 1,
  },
  ficheName: {
    ...Typography.body,
    marginBottom: 2,
  },
  ficheSource: {
    ...Typography.caption,
  },
  fileTypeBadge: {
    paddingHorizontal: Spacing.sm,
    paddingVertical: 2,
    borderRadius: BorderRadius.sm,
  },
  annotationBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    justifyContent: "center",
    alignItems: "center",
  },
  fileTypeText: {
    ...Typography.caption,
    fontWeight: "600",
    fontSize: 10,
  },
  separator: {
    height: Spacing.sm,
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
  retryButton: {
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.sm,
    borderRadius: BorderRadius.full,
    marginTop: Spacing.sm,
  },
  retryText: {
    color: "#FFFFFF",
    fontWeight: "600",
  },
});
