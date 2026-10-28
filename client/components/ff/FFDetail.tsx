import React from "react";
import { Modal, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Feather } from "@expo/vector-icons";
import { BackgroundView } from "@/components/BackgroundView";
import { ThemedText } from "@/components/ThemedText";
import { FFThumbnail } from "@/components/FFThumbnail";
import { useTheme } from "@/hooks/useTheme";
import {
  ffCategories,
  ffLocation,
  ffTitle,
  groupFFFiles,
} from "@/lib/ff-filters";
import type { FFItem, FFProduct } from "@/shared/ff";
import { FFAccordion } from "./FFControls";
import {
  FFFiles,
  FFFileNotice,
  FFPreview,
  useFFFileAccess,
  type FFFileAccessController,
} from "./FFFiles";
import { ffReadable, ffSpecLabel, ffSpecificationText } from "./ff-display";
import { styles } from "./ff.styles";

function Field({
  label,
  value,
}: {
  label: string;
  value: string | null | undefined;
}) {
  const { theme } = useTheme();
  return (
    <View style={styles.field}>
      <ThemedText type="small" style={{ color: theme.textSecondary }}>
        {label}
      </ThemedText>
      <ThemedText selectable>{value?.trim() || "Non renseigné"}</ThemedText>
    </View>
  );
}
function Product({
  product,
  access,
}: {
  product: FFProduct;
  access: FFFileAccessController;
}) {
  const { theme } = useTheme();
  return (
    <View>
      <Field label="Description" value={product.description} />
      <Field label="Fabricant" value={product.manufacturer?.name} />
      <Field label="Référence fabricant" value={product.manufacturerRef} />
      <Field label="Fournisseur" value={product.supplier?.name} />
      <Field label="Référence fournisseur" value={product.supplierRef} />
      <Field label="Dimensions" value={product.dimensions} />
      <Field label="Couleur" value={product.colour} />
      {(
        [
          ["Lien produit", product.productLink],
          ["Lien média", product.mediaLink],
        ] as const
      ).map(([label, url]) =>
        url ? (
          <Pressable
            key={label}
            accessibilityRole="link"
            onPress={() => {
              void access.openLink(url);
            }}
            style={[styles.file, { borderColor: theme.border }]}
          >
            <Feather name="external-link" size={18} color={theme.primary} />
            <View style={styles.flex}>
              <ThemedText>{label}</ThemedText>
              <ThemedText type="small">{url}</ThemedText>
            </View>
          </Pressable>
        ) : null,
      )}
    </View>
  );
}
export function FFDetail({
  item,
  projectId,
  projectName,
  onClose,
}: {
  item: FFItem;
  projectId: string;
  projectName: string;
  onClose: () => void;
}) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const access = useFFFileAccess(projectId, item.id);
  const grouped = groupFFFiles(item.files);
  const options = [...(item.options || [])].sort(
    (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0),
  );
  const optionDocs = options
    .map((option, index) => ({
      option,
      label: option.title || option.description || `Option ${index + 1}`,
      documents: groupFFFiles(option.files).documents,
    }))
    .filter((entry) => entry.documents.length);
  const documents = [
    ...grouped.documents,
    ...optionDocs.flatMap((entry) => entry.documents),
  ];
  const available = documents.filter((file) => file.available).length;
  const image =
    grouped.images.find(
      (file) => file.available && file.kind === "main_image",
    ) || grouped.images.find((file) => file.available);
  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={onClose}
    >
      <BackgroundView style={styles.page}>
        <View
          style={[
            styles.header,
            {
              paddingTop: insets.top + 8,
              paddingLeft: insets.left + 16,
              paddingRight: insets.right + 16,
              borderColor: theme.border,
            },
          ]}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Revenir aux résultats F&F"
            onPress={onClose}
            style={styles.icon}
          >
            <Feather name="chevron-left" size={24} color={theme.primary} />
          </Pressable>
          <View style={styles.flex}>
            <ThemedText style={{ fontWeight: "600" }}>Résultats F&F</ThemedText>
            <ThemedText type="small">{projectName}</ThemedText>
          </View>
        </View>
        <ScrollView
          contentContainerStyle={[
            styles.content,
            {
              paddingBottom: insets.bottom + 32,
              paddingLeft: insets.left + 24,
              paddingRight: insets.right + 24,
            },
          ]}
        >
          <View style={{ gap: 6 }}>
            <ThemedText style={[styles.eyebrow, { color: theme.primary }]}>
              {ffCategories[item.itemCategory]}
              {item.itemCode ? ` · ${item.itemCode}` : ""}
            </ThemedText>
            <ThemedText type="h2" accessibilityRole="header">
              {ffTitle(item)}
            </ThemedText>
            <ThemedText type="small" style={{ color: theme.textSecondary }}>
              {ffLocation(item)}
            </ThemedText>
          </View>
          <View
            style={[
              styles.panel,
              {
                borderColor: theme.border,
                backgroundColor: theme.backgroundSecondary,
              },
            ]}
          >
            <ThemedText type="h3" accessibilityRole="header">
              Documents et fiches techniques
            </ThemedText>
            <ThemedText type="small" accessibilityLiveRegion="polite">
              {documents.length} document{documents.length !== 1 ? "s" : ""} ·{" "}
              {available} disponible{available !== 1 ? "s" : ""}
              {optionDocs.length ? " · options incluses" : ""}
            </ThemedText>
            <FFFileNotice access={access} />
            <FFFiles
              files={grouped.documents}
              access={access}
              emptyLabel={
                documents.length
                  ? "Aucun document joint à l’article principal."
                  : "Aucun document ni fiche technique joint à cet article ou à ses options."
              }
            />
            {optionDocs.map(({ option, label, documents: files }) => (
              <View key={option.id} style={{ gap: 8 }}>
                <ThemedText style={{ fontWeight: "600" }}>
                  Option · {label}
                </ThemedText>
                <FFFiles files={files} access={access} />
              </View>
            ))}
            {documents.length ? (
              <ThemedText type="small" style={{ color: theme.textSecondary }}>
                Les pièces jointes ne sont pas identifiées par type technique
                dans la source.
              </ThemedText>
            ) : null}
          </View>
          <FFAccordion
            title="Spécifications"
            summary={
              item.specification
                ? `${Object.keys(item.specification).length} caractéristiques`
                : "Non renseignées"
            }
          >
            <Field
              label="Type"
              value={item.itemType?.name || item.itemType?.code}
            />
            {item.specification && Object.keys(item.specification).length ? (
              Object.entries(item.specification).map(([key, value]) => (
                <Field
                  key={key}
                  label={ffSpecLabel(key)}
                  value={ffSpecificationText(value)}
                />
              ))
            ) : (
              <ThemedText>Aucune spécification renseignée.</ThemedText>
            )}
          </FFAccordion>
          <FFAccordion
            title="Produit et fournisseurs"
            summary={
              item.manufacturer?.name || "Description, dimensions et références"
            }
          >
            <Field label="Code article" value={item.itemCode} />
            <Product product={item} access={access} />
            <FFFileNotice access={access} />
          </FFAccordion>
          <FFAccordion
            title="Pièces et localisation"
            summary={ffLocation(item)}
          >
            <Field
              label="Portée"
              value={
                item.appliesToWholeProject == null
                  ? null
                  : item.appliesToWholeProject
                    ? "Tout le projet"
                    : "Pièces affectées"
              }
            />
            <Field
              label="Pièces"
              value={ffLocation({ ...item, appliesToWholeProject: false })}
            />
          </FFAccordion>
          <FFAccordion
            title="États de suivi"
            summary={`Décision : ${ffReadable(item.decisionStatus)}${item.isDraft ? " · Brouillon" : ""}${item.isVerified === false ? " · Non vérifié" : ""}`}
          >
            <Field
              label="Décision client"
              value={ffReadable(item.decisionStatus)}
            />
            <Field label="Commande" value={ffReadable(item.orderStatus)} />
            <Field
              label="Publication"
              value={
                item.isDraft == null
                  ? null
                  : item.isDraft
                    ? "Brouillon"
                    : "Hors brouillon"
              }
            />
            <Field
              label="Vérification"
              value={
                item.isVerified == null
                  ? null
                  : item.isVerified
                    ? "Vérifié"
                    : "Non vérifié"
              }
            />
            <Field
              label="Statut de la fiche produit"
              value={ffReadable(item.dataSheetStatus)}
            />
            <Field
              label="Dernière mise à jour"
              value={
                item.updatedAt && !Number.isNaN(Date.parse(item.updatedAt))
                  ? new Date(item.updatedAt).toLocaleString("fr-FR")
                  : null
              }
            />
          </FFAccordion>
          <FFAccordion
            title="Options alternatives"
            summary={`${options.length} option${options.length !== 1 ? "s" : ""}`}
          >
            {options.length ? (
              options.map((option, index) => (
                <View
                  key={option.id}
                  style={[styles.panel, { borderColor: theme.border }]}
                >
                  <ThemedText type="h3">
                    {option.title ||
                      option.description ||
                      `Option ${index + 1}`}
                  </ThemedText>
                  <Field
                    label="Statut"
                    value={ffReadable(option.optionStatus)}
                  />
                  <Product product={option} access={access} />
                  <ThemedText style={{ fontWeight: "600" }}>
                    Fichiers de l’option · {option.files?.length || 0}
                  </ThemedText>
                  <FFFiles files={option.files || []} access={access} />
                </View>
              ))
            ) : (
              <ThemedText>Aucune option alternative.</ThemedText>
            )}
            <FFFileNotice access={access} />
          </FFAccordion>
          <FFAccordion
            title="Photos et images"
            summary={`${grouped.images.length} image${grouped.images.length !== 1 ? "s" : ""} de l’article`}
          >
            {image ? (
              <View style={styles.row}>
                <FFThumbnail
                  projectId={projectId}
                  itemId={item.id}
                  file={image}
                />
                <ThemedText type="small" style={styles.flex}>
                  Aperçu indicatif. Ouvrez le fichier pour consulter l’image.
                </ThemedText>
              </View>
            ) : null}
            <FFFiles
              files={grouped.images}
              access={access}
              emptyLabel="Aucune photo ni image jointe à cet article."
            />
            <FFFileNotice access={access} />
          </FFAccordion>
          <ThemedText type="small" style={{ color: theme.textSecondary }}>
            F&F · Lecture seule
          </ThemedText>
        </ScrollView>
        <FFPreview access={access} />
      </BackgroundView>
    </Modal>
  );
}
