export type RequestReason =
  | 'Not stocked'
  | 'Brand not available'
  | 'Out of stock';

export const REQUEST_REASONS: RequestReason[] = [
  'Not stocked',
  'Brand not available',
  'Out of stock',
];

export interface AppUser {
  id: number;
  uid: string;
  email: string;
  displayName: string | null;
  role: 'admin' | 'pharmacist';
  createdAt?: string;
}

export interface Branch {
  id: number;
  slug: string;
  name: string;
}

export interface Drug {
  id: number;
  genericName: string;
  activeIngredient: string;
  strength?: string | null;
  dosageForm?: string | null;
  brands: string[];
  source: string;
  needsReview?: boolean;
  active: boolean;
}

export type BrandSuggestionSource =
  | 'catalog'
  | 'nafdac_greenbook'
  | 'healthplus_ng'
  | 'supermart_ng'
  | 'vitabiotics'
  | 'emc_uk'
  | 'nih_dsld'
  | 'openfda'
  | 'web_search';

export interface BrandSuggestion {
  brandName: string;
  genericName: string;
  activeIngredient: string;
  drugId?: number;
  strength?: string;
  dosageForm?: string;
  nafdacRegNo?: string;
  source: BrandSuggestionSource;
}

export interface DrugRequestItem {
  id: number;
  branchId: number;
  branchName: string;
  drugId: number;
  genericName: string;
  activeIngredient: string;
  strength: string | null;
  dosageForm: string | null;
  requestedBrandText: string | null;
  reason: string;
  alternativeAccepted: boolean | null;
  quantityRequested: number | null;
  notes: string | null;
  createdByUid: string;
  createdByLabel: string | null;
  editedByLabel: string | null;
  createdAt: string;
  lastEditedAt: string | null;
  canEdit: boolean;
  canDelete: boolean;
}

export interface BrandBreakdownItem {
  brand: string;
  count: number;
  alternativeAcceptedYes: number;
  alternativeAcceptedNo: number;
}

export interface LabelCountItem {
  label: string;
  count: number;
}

export interface SummaryReportRow {
  groupKey: string;
  genericName: string;
  strength: string | null;
  dosageForm: string | null;
  activeIngredient: string;
  requestCount: number;
  totalQuantity: number;
  entriesWithoutQuantity: number;
  brandRequestCount: number;
  alternativeAcceptedCount: number;
  alternativeDeclinedCount: number;
  byBrand: BrandBreakdownItem[];
  byReason: LabelCountItem[];
  byBranch: LabelCountItem[];
  lastRequestedAt: string;
}

export interface BrandReportRow {
  brandKey: string;
  brandName: string;
  requestCount: number;
  alternativeAcceptedCount: number;
  alternativeDeclinedCount: number;
  byBranch: LabelCountItem[];
  byReason: LabelCountItem[];
  byDrug: LabelCountItem[];
  lastRequestedAt: string;
}

export interface NafdacBulkMatchItem {
  uploadedName: string;
  matched: boolean;
  genericName: string;
  activeIngredient: string;
  matchedBrandName: string | null;
  strength: string | null;
  dosageForm: string | null;
  nafdacRegNo: string | null;
  source: 'nafdac_greenbook' | 'unmatched_fallback';
}


