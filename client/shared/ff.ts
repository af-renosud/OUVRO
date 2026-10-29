/** Public read-only ARCHIDOC F&F v1 payload. No private notes or contacts. */
export type FFCategory = "FIXTURE" | "COLOUR" | "FINISH";
export type FFCompany = { id: number | string; name: string | null };
export type FFFile = {
  id: string;
  name: string | null;
  kind:
    | "main_image"
    | "reference_image"
    | "colour_image"
    | "finish_image"
    | "attachment";
  size: number | null;
  available: boolean;
  accessUrl?: string | null;
};
export type FFProduct = {
  title?: string | null;
  description: string | null;
  manufacturer: FFCompany | null;
  supplier: FFCompany | null;
  manufacturerRef: string | null;
  supplierRef: string | null;
  dimensions: string | null;
  colour: string | null;
  productLink: string | null;
  mediaLink: string | null;
  files: FFFile[] | null;
};
export type FFOption = FFProduct & {
  id: number;
  optionStatus: string | null;
  sortOrder: number | null;
};
export type FFSpecificationValue =
  | string
  | number
  | boolean
  | null
  | FFSpecificationValue[]
  | { [key: string]: FFSpecificationValue };
export type FFItem = FFProduct & {
  id: number;
  projectId: string;
  itemCategory: FFCategory;
  itemCode: string | null;
  itemType: {
    id: number | string;
    code: string | null;
    name: string | null;
    category: string | null;
  } | null;
  specification: Record<string, FFSpecificationValue> | null;
  decisionStatus: string | null;
  orderStatus: string | null;
  isDraft: boolean | null;
  isVerified: boolean | null;
  dataSheetStatus: string | null;
  appliesToWholeProject: boolean | null;
  roomRefs: string[] | null;
  rooms: { reference: string; label: string | null }[] | null;
  options: FFOption[] | null;
  updatedAt: string | null;
};
export type FFEnvelope = {
  version: 1;
  projectId: string;
  items: FFItem[];
  total: number;
  pagination: null;
};
export type FFFileAccess = {
  id: string;
  name: string | null;
  source: "managed" | "inline" | "external";
  url: string;
  expiresInSeconds: number | null;
};
