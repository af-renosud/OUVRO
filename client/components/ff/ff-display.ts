import type { FFFile, FFSpecificationValue } from "@/shared/ff";

export const ffFileKinds: Record<FFFile["kind"], string> = {
  main_image: "Photo principale",
  reference_image: "Photo de référence",
  colour_image: "Image couleur",
  finish_image: "Image finition",
  attachment: "Document joint",
};
const labels: Record<string, string> = {
  PENDING: "En attente",
  CONFIRMED: "Confirmé",
  APPROVED: "Approuvé",
  REJECTED: "Refusé",
  UNCONFIRMED: "Non confirmé",
  UNDECIDED: "À décider",
  NOT_ORDERED: "Non commandé",
  ORDERED: "Commandé",
  DELIVERED: "Livré",
  RECEIVED: "Reçu",
  NONE: "Aucun",
  DRAFT: "Brouillon",
  SELECTED: "Retenu",
  NOT_REQUIRED: "Non requis",
  REQUIRED: "Requis",
  MISSING: "Manquant",
  AVAILABLE: "Disponible",
  COMPLETE: "Complet",
  INCOMPLETE: "Incomplet",
  TO_ORDER: "À commander",
};
export function ffReadable(value: string | null | undefined) {
  return value
    ? labels[value] ||
        value
          .replace(/([a-z])([A-Z])/g, "$1 $2")
          .replace(/[_-]/g, " ")
          .toLocaleLowerCase("fr")
    : "Non renseigné";
}
const specLabels: Record<string, string> = {
  colour: "Couleur",
  color: "Couleur",
  finish: "Finition",
  colourCode: "Code couleur",
  colorCode: "Code couleur",
  colourName: "Nom de couleur",
  finishCode: "Code finition",
  finishName: "Nom de finition",
  material: "Matériau",
  planDescription: "Description au plan",
  specialInstructions: "Instructions particulières",
  sheen: "Brillance",
  ral: "RAL",
  ncs: "NCS",
  application: "Application",
  texture: "Texture",
  brand: "Marque",
};
export const ffSpecLabel = (key: string) => specLabels[key] || ffReadable(key);
export function ffSpecificationText(value: FFSpecificationValue): string {
  if (value === null) return "Non renseigné";
  if (typeof value === "boolean") return value ? "Oui" : "Non";
  if (Array.isArray(value)) return value.map(ffSpecificationText).join(" · ");
  if (typeof value === "object")
    return Object.entries(value)
      .map(
        ([key, entry]) => `${ffSpecLabel(key)} : ${ffSpecificationText(entry)}`,
      )
      .join("\n");
  return String(value);
}
