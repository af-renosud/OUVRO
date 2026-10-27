import React, { useMemo, useState } from "react";
import { View, StyleSheet, Pressable, FlatList, TextInput, ScrollView, Linking, Modal, Image } from "react-native";
import { useHeaderHeight } from "@react-navigation/elements";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRoute, type RouteProp } from "@react-navigation/native";
import { useQuery } from "@tanstack/react-query";
import { Feather } from "@expo/vector-icons";
import { ThemedText } from "@/components/ThemedText";
import { BackgroundView } from "@/components/BackgroundView";
import { FFThumbnail } from "@/components/FFThumbnail";
import { useTheme } from "@/hooks/useTheme";
import { Spacing, BorderRadius, Typography } from "@/constants/theme";
import { fetchFF, fetchFFFile, FFApiError, isHttpUrl } from "@/lib/ff-api";
import type { FFCategory, FFFile, FFItem, FFProduct, FFSpecificationValue } from "@/shared/ff";
import type { RootStackParamList } from "@/navigation/RootStackNavigator";

const categories: Record<FFCategory, string> = { FIXTURE: "Équipements", COLOUR: "Couleurs", FINISH: "Finitions" };
const kinds: Record<FFFile["kind"], string> = { main_image: "Photo principale", reference_image: "Photo de référence", colour_image: "Image couleur", finish_image: "Image finition", attachment: "Document joint" };
const labels: Record<string, string> = {
  PENDING: "En attente", CONFIRMED: "Confirmé", APPROVED: "Approuvé", REJECTED: "Refusé",
  UNCONFIRMED: "Non confirmé", UNDECIDED: "À décider", NOT_ORDERED: "Non commandé", ORDERED: "Commandé",
  DELIVERED: "Livré", RECEIVED: "Reçu", NONE: "Aucun", DRAFT: "Brouillon", SELECTED: "Retenu",
  NOT_REQUIRED: "Non requis", REQUIRED: "Requis", MISSING: "Manquant", AVAILABLE: "Disponible",
  COMPLETE: "Complet", INCOMPLETE: "Incomplet", TO_ORDER: "À commander",
};
function readable(value: string | null | undefined) {
  return value ? labels[value] || value.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]/g, " ").toLocaleLowerCase("fr") : "Non renseigné";
}
function itemTitle(item: FFItem) {
  return item.title?.trim() || item.description?.trim() || [item.itemType?.name, item.manufacturer?.name, item.manufacturerRef].filter(Boolean).join(" · ") || item.itemCode || "Article sans désignation";
}
function location(item: FFItem) {
  if (item.appliesToWholeProject) return "Tout le projet";
  return item.rooms?.map((room) => room.label ? `${room.reference} · ${room.label}` : room.reference).join(", ") || item.roomRefs?.join(", ") || "Pièce non renseignée";
}
function firstImage(files: FFFile[] | null) {
  return files?.find((file) => file.available && file.kind === "main_image") || files?.find((file) => file.available && file.kind !== "attachment");
}
function specificationText(value: FFSpecificationValue): string {
  if (value === null) return "Non renseigné";
  if (typeof value === "boolean") return value ? "Oui" : "Non";
  if (Array.isArray(value)) return value.map(specificationText).join(" · ");
  if (typeof value === "object") return Object.entries(value).map(([key, entry]) => `${specLabel(key)} : ${specificationText(entry)}`).join("\n");
  return String(value);
}
const specLabels: Record<string, string> = {
  colour: "Couleur", color: "Couleur", finish: "Finition", colourCode: "Code couleur", colorCode: "Code couleur",
  colourName: "Nom de couleur", finishCode: "Code finition", finishName: "Nom de finition", material: "Matériau",
  planDescription: "Description au plan", specialInstructions: "Instructions particulières", sheen: "Brillance",
  ral: "RAL", ncs: "NCS", application: "Application", texture: "Texture", brand: "Marque",
};
function specLabel(key: string) { return specLabels[key] || readable(key); }
const fold = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("fr");

export default function FichesScreen() {
  const { theme } = useTheme();
  const headerHeight = useHeaderHeight();
  const insets = useSafeAreaInsets();
  const { params: { projectId, projectName } } = useRoute<RouteProp<RootStackParamList, "FichesScreen">>();
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<FFCategory | null>(null);
  const [room, setRoom] = useState<string | null>(null);
  const [selected, setSelected] = useState<FFItem | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ file: FFFile; itemId: number; url: string | null } | null>(null);
  const query = useQuery({
    queryKey: ["ff", projectId], queryFn: () => fetchFF(projectId), enabled: !!projectId,
    staleTime: 60_000, retry: false,
  });
  const items = query.data?.items;
  const rooms = useMemo(() => {
    const entries = new Map<string, string>();
    for (const item of items || []) {
      for (const ref of item.roomRefs || []) entries.set(ref, entries.get(ref) || ref);
      for (const entry of item.rooms || []) entries.set(entry.reference, entry.label ? `${entry.reference} · ${entry.label}` : entry.reference);
    }
    return Array.from(entries).sort((a, b) => a[1].localeCompare(b[1], "fr"));
  }, [items]);
  const filtered = useMemo(() => (items || []).filter((item) => {
    const matchesRoom = room === null || (room === "__whole" ? item.appliesToWholeProject : item.appliesToWholeProject || item.roomRefs?.includes(room) || item.rooms?.some((entry) => entry.reference === room));
    const haystack = [itemTitle(item), item.itemCode, item.description, item.manufacturer?.name, item.supplier?.name, item.manufacturerRef, item.supplierRef, item.dimensions, item.colour, item.itemType?.name, location(item), categories[item.itemCategory]].filter(Boolean).join(" ");
    return (!category || item.itemCategory === category) && matchesRoom && fold(haystack).includes(fold(search.trim()));
  }), [items, category, room, search]);

  const openLink = async (url: string) => {
    setFileError(null);
    if (!isHttpUrl(url)) { setFileError("Ce lien n’est pas une adresse HTTP(S) valide."); return; }
    try { await Linking.openURL(url); } catch { setFileError("Impossible d’ouvrir ce lien sur cet appareil. Réessayez."); }
  };
  const openFile = async (itemId: number, file: FFFile) => {
    if (!file.available || opening) return;
    setOpening(file.id);
    setFileError(null);
    try {
      const access = await fetchFFFile(projectId, itemId, file.id);
      if (access.source === "inline" || file.kind !== "attachment" || /\.(png|jpe?g|gif|webp|bmp)(?:$|\?)/i.test(file.name || "")) {
        setPreview({ file, itemId, url: access.url });
      } else await Linking.openURL(access.url);
    } catch (error) {
      setFileError(error instanceof FFApiError ? error.message : "Impossible d’ouvrir le fichier. Touchez-le pour réessayer.");
    } finally { setOpening(null); }
  };
  const text = (value: string, secondary = false) => <ThemedText style={{ color: secondary ? theme.textSecondary : theme.text }}>{value}</ThemedText>;
  const field = (label: string, value: string | null | undefined) => (
    <View key={label} style={styles.field}>
      <ThemedText style={[styles.caption, { color: theme.textSecondary }]}>{label}</ThemedText>
      {text(value?.trim() || "Non renseigné")}
    </View>
  );
  const sectionTitle = (value: string) => <ThemedText style={[styles.sectionTitle, { color: theme.text }]}>{value}</ThemedText>;
  const chip = (label: string, active: boolean, onPress: () => void) => (
    <Pressable key={label} accessibilityRole="button" accessibilityState={{ selected: active }} onPress={onPress} style={[styles.chip, { backgroundColor: active ? theme.primary : theme.backgroundSecondary, borderColor: active ? theme.primary : theme.border }]}>
      <ThemedText style={[styles.caption, { color: active ? theme.buttonText : theme.text }]}>{label}</ThemedText>
    </Pressable>
  );
  const filesView = (files: FFFile[] | null, itemId: number) => (
    <View style={styles.files}>
      {!files?.length ? text("Aucun fichier joint.", true) : files.map((file) => (
        <Pressable key={file.id} accessibilityRole="button" accessibilityLabel={`${file.name || kinds[file.kind]}${file.available ? ", ouvrir" : ", indisponible"}`} accessibilityState={{ disabled: !file.available || !!opening }} disabled={!file.available || !!opening} onPress={() => openFile(itemId, file)} style={[styles.file, { backgroundColor: theme.backgroundSecondary, borderColor: theme.border }]}>
          <Feather name={file.available ? (file.kind === "attachment" ? "file-text" : "image") : "file-minus"} size={21} color={file.available ? theme.primary : theme.textTertiary} />
          <View style={styles.flex}>
            {text(file.name || kinds[file.kind])}
            <ThemedText style={[styles.caption, { color: file.available ? theme.textSecondary : theme.error }]}>
              {!file.available ? "Fichier indisponible · référence non prise en charge" : opening === file.id ? "Obtention d’un nouvel accès…" : `${kinds[file.kind]}${file.size != null ? ` · ${file.size < 1024 * 1024 ? `${Math.ceil(file.size / 1024)} Ko` : `${(file.size / (1024 * 1024)).toFixed(1)} Mo`}` : ""}`}
            </ThemedText>
          </View>
          {file.available ? <Feather name="external-link" size={17} color={theme.textSecondary} /> : null}
        </Pressable>
      ))}
    </View>
  );
  const productView = (product: FFProduct) => (
    <View>
      {field("Description", product.description)}
      {field("Fabricant", product.manufacturer?.name)}
      {field("Référence fabricant", product.manufacturerRef)}
      {field("Fournisseur", product.supplier?.name)}
      {field("Référence fournisseur", product.supplierRef)}
      {field("Dimensions", product.dimensions)}
      {field("Couleur", product.colour)}
      {([["Lien produit", product.productLink], ["Lien média", product.mediaLink]] as const).map(([label, url]) => url ? (
        <Pressable key={label} accessibilityRole="link" onPress={() => openLink(url)} style={[styles.file, { borderColor: theme.border }]}>
          <Feather name="external-link" size={18} color={theme.primary} /><View style={styles.flex}>{text(label)}<ThemedText numberOfLines={2} style={[styles.caption, { color: theme.textSecondary }]}>{url}</ThemedText></View>
        </Pressable>
      ) : null)}
    </View>
  );
  const errorView = fileError ? <View accessibilityRole="alert" style={[styles.notice, { backgroundColor: theme.backgroundSecondary }]}><Feather name="alert-circle" size={19} color={theme.error} /><View style={styles.flex}>{text(fileError)}</View></View> : null;
  const reset = () => { setSearch(""); setCategory(null); setRoom(null); };

  return (
    <BackgroundView style={styles.container}>
      <View style={[styles.container, { paddingTop: headerHeight + Spacing.md }]}>
        <View style={styles.heading}>
          <ThemedText style={[styles.eyebrow, { color: theme.primary }]}>F&F · LECTURE SEULE</ThemedText>
          <ThemedText style={[styles.title, { color: theme.text }]}>Équipements & finitions</ThemedText>
          {text(projectName, true)}
          <View style={[styles.search, { backgroundColor: theme.backgroundSecondary, borderColor: theme.border }]}>
            <Feather name="search" size={20} color={theme.textSecondary} />
            <TextInput accessibilityLabel="Rechercher un article F&F" placeholder="Produit, référence, fabricant…" placeholderTextColor={theme.textTertiary} value={search} onChangeText={setSearch} style={[styles.input, { color: theme.text }]} autoCorrect={false} />
            {search ? <Pressable accessibilityRole="button" accessibilityLabel="Effacer la recherche" onPress={() => setSearch("")} style={styles.clear}><Feather name="x" size={19} color={theme.textSecondary} /></Pressable> : null}
          </View>
        </View>
        <View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
            {chip("Tous les types", !category, () => setCategory(null))}
            {(Object.keys(categories) as FFCategory[]).map((key) => chip(categories[key], category === key, () => setCategory(key)))}
          </ScrollView>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
            {chip("Toutes les pièces", !room, () => setRoom(null))}
            {items?.some((item) => item.appliesToWholeProject) ? chip("Tout le projet", room === "__whole", () => setRoom("__whole")) : null}
            {rooms.map(([reference, label]) => chip(label, room === reference, () => setRoom(reference)))}
          </ScrollView>
        </View>
        {!query.isLoading && !query.isError ? <View style={styles.count}>{text(`${filtered.length} article${filtered.length !== 1 ? "s" : ""}${items && filtered.length !== items.length ? ` sur ${items.length}` : ""}`, true)}</View> : null}
        <FlatList
          data={query.isError ? [] : filtered}
          keyExtractor={(item) => String(item.id)}
          keyboardShouldPersistTaps="handled"
          refreshing={query.isRefetching}
          onRefresh={() => { void query.refetch(); }}
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + Spacing.xl }]}
          ItemSeparatorComponent={() => <View style={{ height: Spacing.sm }} />}
          renderItem={({ item }) => (
            <Pressable accessibilityRole="button" onPress={() => { setSelected(item); setFileError(null); }} style={({ pressed }) => [styles.card, { backgroundColor: theme.backgroundSecondary, borderColor: theme.border, opacity: pressed ? 0.75 : 1 }]}>
              <FFThumbnail projectId={projectId} itemId={item.id} file={firstImage(item.files)} />
              <View style={styles.flex}>
                <ThemedText style={[styles.eyebrow, { color: theme.primary }]}>{categories[item.itemCategory]}{item.itemCode ? ` · ${item.itemCode}` : ""}</ThemedText>
                <ThemedText style={[styles.cardTitle, { color: theme.text }]} numberOfLines={3}>{itemTitle(item)}</ThemedText>
                {item.manufacturer?.name ? <ThemedText style={[styles.caption, { color: theme.textSecondary }]}>{item.manufacturer.name}</ThemedText> : null}
                <ThemedText style={[styles.caption, { color: theme.textSecondary }]} numberOfLines={2}>{location(item)}</ThemedText>
                <View style={styles.statuses}>
                  <ThemedText style={[styles.badge, { color: theme.primary, backgroundColor: theme.backgroundTertiary }]}>Décision : {readable(item.decisionStatus)}</ThemedText>
                  {item.isDraft ? <ThemedText style={[styles.badge, { color: theme.warning, backgroundColor: theme.backgroundTertiary }]}>Brouillon</ThemedText> : null}
                  {item.isVerified === false ? <ThemedText style={[styles.badge, { color: theme.textSecondary, backgroundColor: theme.backgroundTertiary }]}>Non vérifié</ThemedText> : null}
                </View>
              </View>
              <Feather name="chevron-right" size={17} color={theme.textTertiary} />
            </Pressable>
          )}
          ListEmptyComponent={query.isLoading ? (
            <View accessibilityLabel="Chargement des articles" style={styles.skeletons}>{[0, 1, 2, 3].map((key) => <View key={key} style={[styles.skeleton, { backgroundColor: theme.backgroundSecondary }]}><View style={[styles.skeletonImage, { backgroundColor: theme.backgroundTertiary }]} /><View style={styles.flex}><View style={[styles.skeletonLine, { backgroundColor: theme.border }]} /><View style={[styles.skeletonLine, { width: "64%", backgroundColor: theme.border }]} /></View></View>)}{text("Chargement des articles…", true)}</View>
          ) : (
            <View style={styles.empty}>
              <Feather name={query.isError ? "alert-circle" : "layers"} size={38} color={theme.primary} />
              {sectionTitle(query.isError ? "F&F indisponible" : items?.length ? "Aucun résultat" : "Aucun article F&F")}
              {text(query.isError ? query.error instanceof Error ? query.error.message : "Impossible de charger les articles." : items?.length ? "Essayez une autre référence ou élargissez les filtres." : "Ce projet ne contient aucun équipement, couleur ou finition éligible.", true)}
              <Pressable accessibilityRole="button" onPress={query.isError || !items?.length ? () => { void query.refetch(); } : reset} style={[styles.button, { backgroundColor: theme.primary }]}><ThemedText style={{ color: theme.buttonText }}>{query.isError || !items?.length ? "Réessayer" : "Effacer les filtres"}</ThemedText></Pressable>
            </View>
          )}
        />
      </View>
      <Modal visible={!!selected} animationType="slide" onRequestClose={() => { setSelected(null); setPreview(null); }} presentationStyle="fullScreen">
        <BackgroundView style={styles.container}>
          <View style={[styles.modalHeader, { paddingTop: insets.top + Spacing.sm, borderColor: theme.border }]}>
            <View style={styles.flex}>{text("F&F · Détail de l’article")}{text(projectName, true)}</View>
            <Pressable accessibilityRole="button" accessibilityLabel="Fermer le détail" onPress={() => { setSelected(null); setPreview(null); }} style={styles.clear}><Feather name="x" size={24} color={theme.text} /></Pressable>
          </View>
          {selected ? <ScrollView contentContainerStyle={[styles.detail, { paddingBottom: insets.bottom + Spacing.xl }]}>
            <View style={styles.detailIdentity}>
              <FFThumbnail key={selected.id} projectId={projectId} itemId={selected.id} file={firstImage(selected.files)} />
              <View style={styles.flex}><ThemedText style={[styles.eyebrow, { color: theme.primary }]}>{categories[selected.itemCategory]}</ThemedText><ThemedText style={[styles.title, { color: theme.text }]}>{itemTitle(selected)}</ThemedText></View>
            </View>
            {field("Code article", selected.itemCode)}
            {field("Type", selected.itemType?.name || selected.itemType?.code)}
            {field("Localisation", location(selected))}
            {sectionTitle("États de suivi")}
            <View style={[styles.panel, { backgroundColor: theme.backgroundSecondary }]}>
              {field("Décision client", readable(selected.decisionStatus))}
              {field("Commande", readable(selected.orderStatus))}
              {field("Publication", selected.isDraft == null ? null : selected.isDraft ? "Brouillon" : "Hors brouillon")}
              {field("Vérification", selected.isVerified == null ? null : selected.isVerified ? "Vérifié" : "Non vérifié")}
              {field("Statut de la fiche produit", readable(selected.dataSheetStatus))}
            </View>
            {sectionTitle("Produit")}
            {productView(selected)}
            {sectionTitle("Spécifications")}
            {selected.specification && Object.keys(selected.specification).length ? Object.entries(selected.specification).map(([key, value]) => field(specLabel(key), specificationText(value))) : text("Aucune spécification renseignée.", true)}
            {sectionTitle(`Fichiers · ${selected.files?.length || 0}`)}
            {errorView}
            {filesView(selected.files, selected.id)}
            {sectionTitle(`Options alternatives · ${selected.options?.length || 0}`)}
            {selected.options?.length ? [...selected.options].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)).map((option, index) => (
              <View key={option.id} style={[styles.panel, { borderWidth: 1, borderColor: theme.border }]}>
                <View style={styles.detailIdentity}><FFThumbnail projectId={projectId} itemId={selected.id} file={firstImage(option.files)} /><View style={styles.flex}>{sectionTitle(option.title || option.description || `Option ${index + 1}`)}{text(`Statut : ${readable(option.optionStatus)}`, true)}</View></View>
                {productView(option)}
                {sectionTitle("Fichiers de l’option")}
                {filesView(option.files, selected.id)}
              </View>
            )) : text("Aucune option alternative.", true)}
            {field("Dernière mise à jour", selected.updatedAt && !Number.isNaN(Date.parse(selected.updatedAt)) ? new Date(selected.updatedAt).toLocaleString("fr-FR") : null)}
          </ScrollView> : null}
          <Modal visible={!!preview} animationType="fade" onRequestClose={() => setPreview(null)}>
            <BackgroundView style={[styles.container, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
              <View style={styles.modalHeader}><View style={styles.flex}>{text(preview?.file.name || "Aperçu")}</View><Pressable accessibilityRole="button" accessibilityLabel="Fermer l’aperçu" style={styles.clear} onPress={() => setPreview(null)}><Feather name="x" size={24} color={theme.text} /></Pressable></View>
              {preview?.url ? <Image source={{ uri: preview.url }} style={styles.preview} resizeMode="contain" onError={() => { setPreview((value) => value ? { ...value, url: null } : null); setFileError("L’image n’a pas pu être chargée. Demandez un nouvel accès."); }} /> : <View style={styles.empty}>{text(fileError || "Aperçu indisponible.", true)}</View>}
              <Pressable accessibilityRole="button" disabled={!!opening} style={[styles.button, { backgroundColor: theme.primary, margin: Spacing.lg }]} onPress={() => { if (preview) void openFile(preview.itemId, preview.file); }}><ThemedText style={{ color: theme.buttonText }}>{opening ? "Obtention d’un nouvel accès…" : "Recharger avec un nouvel accès"}</ThemedText></Pressable>
            </BackgroundView>
          </Modal>
        </BackgroundView>
      </Modal>
    </BackgroundView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  flex: { flex: 1, minWidth: 0 },
  heading: { paddingHorizontal: Spacing.lg, gap: 5, paddingBottom: Spacing.md },
  eyebrow: { ...Typography.caption, fontWeight: "700", letterSpacing: 0.7 },
  title: { ...Typography.h2, marginBottom: 4 },
  search: { flexDirection: "row", alignItems: "center", paddingLeft: 14, borderWidth: 1, borderRadius: BorderRadius.md, marginTop: 12 },
  input: { flex: 1, minWidth: 0, minHeight: 48, paddingHorizontal: 10, fontSize: 15 },
  clear: { minWidth: 48, minHeight: 48, alignItems: "center", justifyContent: "center" },
  filters: { paddingHorizontal: Spacing.lg, gap: 8, paddingBottom: 8 },
  chip: { paddingHorizontal: 14, paddingVertical: 11, borderRadius: BorderRadius.full, borderWidth: 1, justifyContent: "center", minHeight: 44 },
  count: { paddingHorizontal: Spacing.lg, paddingVertical: 9 },
  list: { paddingHorizontal: Spacing.lg, flexGrow: 1 },
  card: { flexDirection: "row", alignItems: "center", gap: 12, padding: 13, borderRadius: BorderRadius.md, borderWidth: 1 },
  cardTitle: { ...Typography.body, fontWeight: "700", marginVertical: 4 },
  caption: { ...Typography.caption, lineHeight: 19 },
  statuses: { flexDirection: "row", flexWrap: "wrap", gap: 5, marginTop: 8 },
  badge: { fontSize: 11, lineHeight: 17, paddingHorizontal: 7, paddingVertical: 3, borderRadius: 5 },
  empty: { alignItems: "center", paddingVertical: 40, paddingHorizontal: 14, gap: 15 },
  button: { minHeight: 48, borderRadius: BorderRadius.md, alignItems: "center", justifyContent: "center", padding: 13 },
  skeletons: { gap: 12, paddingTop: 12 },
  skeleton: { flexDirection: "row", alignItems: "center", gap: 15, padding: 15, borderRadius: BorderRadius.md },
  skeletonImage: { width: 76, height: 88, borderRadius: 10 },
  skeletonLine: { height: 12, borderRadius: 4, marginVertical: 8 },
  modalHeader: { flexDirection: "row", alignItems: "center", paddingHorizontal: Spacing.lg, paddingBottom: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  detail: { padding: Spacing.lg, gap: 8 },
  detailIdentity: { flexDirection: "row", alignItems: "center", gap: 16, marginBottom: 10 },
  sectionTitle: { ...Typography.h3, marginTop: 16, marginBottom: 8 },
  field: { paddingVertical: 8, gap: 4 },
  panel: { padding: 16, borderRadius: BorderRadius.md, marginBottom: 8 },
  files: { gap: 8 },
  file: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: BorderRadius.md, borderWidth: 1, marginVertical: 3, minHeight: 64 },
  notice: { flexDirection: "row", gap: 10, padding: 14, borderRadius: BorderRadius.md },
  preview: { flex: 1, width: "100%" },
});
