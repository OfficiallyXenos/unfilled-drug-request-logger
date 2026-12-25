import type {
  BrandBreakdownItem,
  BrandReportRow,
  LabelCountItem,
  NafdacBulkMatchItem,
  SummaryReportRow,
} from '../types.ts';
import { formatLagosDateTime } from './time.ts';

export type { BrandReportRow, SummaryReportRow };

export interface RawReportRow {
  id: number;
  createdAt: string;
  branchName: string;
  genericName: string;
  strength: string | null;
  dosageForm: string | null;
  activeIngredient: string;
  requestedBrandText: string | null;
  reason: string;
  alternativeAccepted: boolean | null;
  quantityRequested: number | null;
  notes: string | null;
  editedByLabel: string | null;
  lastEditedAt: string | null;
}

export interface RequestInputForAggregation {
  id: number;
  branchName: string;
  genericName: string;
  strength?: string | null;
  dosageForm?: string | null;
  activeIngredient: string;
  requestedBrandText: string | null;
  reason: string;
  alternativeAccepted?: boolean | null;
  quantityRequested?: number | null;
  createdAt: string | Date;
}

export function normalizeReasonLabel(reason: string): string {
  if (reason === 'Brand unavailable') return 'Brand not available';
  return reason;
}

export function isBrandReason(reason: string): boolean {
  const norm = normalizeReasonLabel(reason);
  return norm === 'Brand not available';
}

/**
 * Escapes a single CSV cell and neutralizes spreadsheet formula injection.
 */
export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCsv(headers: string[], rows: unknown[][]): string {
  const headerLine = headers.map(escapeCsvCell).join(',');
  const bodyLines = rows.map((row) => row.map(escapeCsvCell).join(','));
  return [headerLine, ...bodyLines].join('\r\n');
}

interface MutableGroupBucket {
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
  brandMap: Map<string, BrandBreakdownItem>;
  reasonMap: Map<string, number>;
  branchMap: Map<string, number>;
  lastRequestedAt: string;
}

/**
 * Aggregates requests grouped by generic name + strength + dosage form,
 * ranked strictly by request count DESC (not quantity), with breakdowns by
 * brand, reason, branch, quantity totals, missing-quantity counts, and
 * brand-alternative acceptance.
 */
export function aggregateRequestsForReport(
  items: RequestInputForAggregation[]
): SummaryReportRow[] {
  const map = new Map<string, MutableGroupBucket>();

  for (const item of items) {
    const cleanGeneric = item.genericName.trim();
    const cleanStrength = item.strength?.trim() || null;
    const cleanForm = item.dosageForm?.trim() || null;
    const groupKey = `${cleanGeneric.toLowerCase()}::${(cleanStrength ?? '').toLowerCase()}::${(cleanForm ?? '').toLowerCase()}`;

    const timestamp =
      item.createdAt instanceof Date
        ? item.createdAt.toISOString()
        : new Date(item.createdAt).toISOString();

    const reasonLabel = normalizeReasonLabel(item.reason);
    const branchLabel = item.branchName.trim() || 'Unknown';
    const brandLabel = (item.requestedBrandText ?? '').trim() || 'Any / Unspecified';
    const qty =
      typeof item.quantityRequested === 'number' &&
      Number.isFinite(item.quantityRequested) &&
      item.quantityRequested > 0
        ? item.quantityRequested
        : null;

    let bucket = map.get(groupKey);
    if (!bucket) {
      bucket = {
        groupKey,
        genericName: cleanGeneric,
        strength: cleanStrength,
        dosageForm: cleanForm,
        activeIngredient: item.activeIngredient.trim() || cleanGeneric,
        requestCount: 0,
        totalQuantity: 0,
        entriesWithoutQuantity: 0,
        brandRequestCount: 0,
        alternativeAcceptedCount: 0,
        alternativeDeclinedCount: 0,
        brandMap: new Map(),
        reasonMap: new Map(),
        branchMap: new Map(),
        lastRequestedAt: timestamp,
      };
      map.set(groupKey, bucket);
    }

    bucket.requestCount += 1;
    if (qty !== null) {
      bucket.totalQuantity += qty;
    } else {
      bucket.entriesWithoutQuantity += 1;
    }

    if (timestamp > bucket.lastRequestedAt) {
      bucket.lastRequestedAt = timestamp;
    }

    bucket.reasonMap.set(
      reasonLabel,
      (bucket.reasonMap.get(reasonLabel) ?? 0) + 1
    );
    bucket.branchMap.set(
      branchLabel,
      (bucket.branchMap.get(branchLabel) ?? 0) + 1
    );

    const isBrandReq = isBrandReason(reasonLabel);
    if (isBrandReq) {
      bucket.brandRequestCount += 1;
    }
    if (item.alternativeAccepted === true) {
      bucket.alternativeAcceptedCount += 1;
    } else if (item.alternativeAccepted === false) {
      bucket.alternativeDeclinedCount += 1;
    }

    if (isBrandReq || (item.requestedBrandText ?? '').trim().length > 0) {
      const brandKey = brandLabel.toLowerCase();
      const existingBrand = bucket.brandMap.get(brandKey);
      if (existingBrand) {
        existingBrand.count += 1;
        if (item.alternativeAccepted === true) {
          existingBrand.alternativeAcceptedYes += 1;
        } else if (item.alternativeAccepted === false) {
          existingBrand.alternativeAcceptedNo += 1;
        }
      } else {
        bucket.brandMap.set(brandKey, {
          brand: brandLabel,
          count: 1,
          alternativeAcceptedYes: item.alternativeAccepted === true ? 1 : 0,
          alternativeAcceptedNo: item.alternativeAccepted === false ? 1 : 0,
        });
      }
    }
  }

  const sortCountsDesc = (
    entries: Iterable<[string, number]>
  ): LabelCountItem[] =>
    Array.from(entries)
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

  const rows: SummaryReportRow[] = Array.from(map.values()).map((bucket) => ({
    groupKey: bucket.groupKey,
    genericName: bucket.genericName,
    strength: bucket.strength,
    dosageForm: bucket.dosageForm,
    activeIngredient: bucket.activeIngredient,
    requestCount: bucket.requestCount,
    totalQuantity: bucket.totalQuantity,
    entriesWithoutQuantity: bucket.entriesWithoutQuantity,
    brandRequestCount: bucket.brandRequestCount,
    alternativeAcceptedCount: bucket.alternativeAcceptedCount,
    alternativeDeclinedCount: bucket.alternativeDeclinedCount,
    byBrand: Array.from(bucket.brandMap.values()).sort(
      (a, b) => b.count - a.count || a.brand.localeCompare(b.brand)
    ),
    byReason: sortCountsDesc(bucket.reasonMap.entries()),
    byBranch: sortCountsDesc(bucket.branchMap.entries()),
    lastRequestedAt: bucket.lastRequestedAt,
  }));

  return rows.sort((a, b) => {
    if (b.requestCount !== a.requestCount) {
      return b.requestCount - a.requestCount;
    }
    return a.genericName.localeCompare(b.genericName);
  });
}

export function formatSummaryReportCsv(rows: SummaryReportRow[]): string {
  const headers = [
    'Rank',
    'Generic Name',
    'Strength',
    'Dosage Form',
    'Active Ingredient',
    'Request Count',
    'Total Quantity',
    'Entries Without Quantity',
    'By Branch',
    'By Reason',
    'By Brand',
    'Brand Requests',
    'Alternatives Accepted (Yes)',
    'Alternatives Declined (No)',
    'Last Requested (Africa/Lagos)',
  ];
  const dataRows = rows.map((r, idx) => [
    idx + 1,
    r.genericName,
    r.strength ?? '',
    r.dosageForm ?? '',
    r.activeIngredient,
    r.requestCount,
    r.totalQuantity,
    r.entriesWithoutQuantity,
    r.byBranch.map((b) => `${b.label}: ${b.count}`).join('; '),
    r.byReason.map((b) => `${b.label}: ${b.count}`).join('; '),
    r.byBrand.map((b) => `${b.brand}: ${b.count}`).join('; '),
    r.brandRequestCount,
    r.alternativeAcceptedCount,
    r.alternativeDeclinedCount,
    formatLagosDateTime(r.lastRequestedAt),
  ]);
  return buildCsv(headers, dataRows);
}

export function formatRawRequestsCsv(rows: RawReportRow[]): string {
  const headers = [
    'Request ID',
    'Timestamp (Africa/Lagos)',
    'Branch',
    'Generic Name',
    'Strength',
    'Dosage Form',
    'Active Ingredient',
    'Reason',
    'Requested Brand',
    'Alternative Accepted',
    'Quantity',
    'Notes',
    'Last Edited By',
    'Last Edited At (Africa/Lagos)',
  ];
  const dataRows = rows.map((r) => [
    r.id,
    formatLagosDateTime(r.createdAt),
    r.branchName,
    r.genericName,
    r.strength ?? '',
    r.dosageForm ?? '',
    r.activeIngredient,
    normalizeReasonLabel(r.reason),
    r.requestedBrandText ?? '',
    r.alternativeAccepted === true
      ? 'Yes'
      : r.alternativeAccepted === false
        ? 'No'
        : '',
    r.quantityRequested ?? '',
    r.notes ?? '',
    r.editedByLabel ?? '',
    r.lastEditedAt ? formatLagosDateTime(r.lastEditedAt) : '',
  ]);
  return buildCsv(headers, dataRows);
}

export function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        cells.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
  }
  cells.push(current.trim());
  return cells;
}

export interface ParsedSeedCsvRow {
  genericName: string;
  activeIngredient: string;
  brands: string[];
}

export function parseCatalogSeedCsv(csvText: string): ParsedSeedCsvRow[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0) return [];

  const firstCells = parseCsvLine(lines[0]).map((c) => c.toLowerCase());
  const hasHeader =
    firstCells.some(
      (c) => c.includes('generic') || c.includes('drug') || c.includes('name')
    ) && lines.length > 1;

  const dataLines = hasHeader ? lines.slice(1) : lines;
  const results: ParsedSeedCsvRow[] = [];

  for (const line of dataLines) {
    const cols = parseCsvLine(line);
    const genericName = (cols[0] ?? '').trim();
    if (!genericName) continue;
    const activeIngredient = (cols[1] ?? '').trim() || genericName;
    const rawBrands = (cols[2] ?? '').trim();
    const brands = rawBrands
      ? Array.from(
          new Set(
            rawBrands
              .split(/[;|]/)
              .map((b) => b.trim())
              .filter(Boolean)
          )
        )
      : [];
    results.push({ genericName, activeIngredient, brands });
  }

  return results;
}

export type BulkDrugInputParseResult =
  | { mode: 'structured_csv'; rows: ParsedSeedCsvRow[] }
  | { mode: 'name_list'; names: string[] };

const SINGLE_COLUMN_HEADER_WORDS = new Set([
  'name',
  'drug',
  'drugs',
  'drug name',
  'drug_name',
  'brand',
  'brands',
  'brand name',
  'brand_name',
  'product',
  'product name',
  'product_name',
  'medication',
  'medications',
  'item',
  'item name',
  'item_name',
]);

export function parseBulkDrugNamesInput(rawText: string): BulkDrugInputParseResult {
  const lines = rawText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length === 0) {
    return { mode: 'name_list', names: [] };
  }

  const firstCells = parseCsvLine(lines[0]).map((c) => c.toLowerCase().trim());
  const isStructuredHeader =
    firstCells.length >= 2 &&
    firstCells.some((c) => c.includes('generic')) &&
    firstCells.some((c) => c.includes('ingredient') || c.includes('brand'));

  if (isStructuredHeader) {
    return {
      mode: 'structured_csv',
      rows: parseCatalogSeedCsv(rawText),
    };
  }

  const hasSingleColHeader =
    lines.length > 1 && SINGLE_COLUMN_HEADER_WORDS.has(firstCells[0] ?? '');
  const dataLines = hasSingleColHeader ? lines.slice(1) : lines;
  const hasMultiColumnCsv = firstCells.length >= 2 && lines.length > 1;

  const rawNames: string[] = [];
  if (dataLines.length === 1 && !dataLines[0].startsWith('"') && /[,;]/.test(dataLines[0])) {
    for (const part of dataLines[0].split(/[,;]/)) {
      const cleaned = part.trim();
      if (cleaned) rawNames.push(cleaned);
    }
  } else {
    for (const line of dataLines) {
      let candidate: string;
      if (hasMultiColumnCsv || line.startsWith('"')) {
        candidate = (parseCsvLine(line)[0] ?? '').trim();
      } else {
        candidate = line.replace(/,+$/, '').trim();
      }
      if (candidate) {
        rawNames.push(candidate);
      }
    }
  }

  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const name of rawNames) {
    const normalized = name.replace(/\s+/g, ' ').trim();
    const key = normalized.toLowerCase();
    if (!normalized || seen.has(key)) continue;
    seen.add(key);
    deduped.push(normalized);
  }

  return { mode: 'name_list', names: deduped };
}


export interface TopDrugChartItem {
  rank: number;
  groupKey: string;
  genericName: string;
  spec: string;
  requestCount: number;
  sharePercent: number;
  byBranch: LabelCountItem[];
  byReason: LabelCountItem[];
  topBrands: { brand: string; count: number }[];
  alternativeAcceptedCount: number;
  alternativeDeclinedCount: number;
}

export interface TopBrandChartItem {
  rank: number;
  brandKey: string;
  brandName: string;
  linkedDrugSummary: string;
  requestCount: number;
  sharePercent: number;
  byBranch: LabelCountItem[];
  byReason: LabelCountItem[];
  topDrugs: LabelCountItem[];
  alternativeAcceptedCount: number;
  alternativeDeclinedCount: number;
}

export interface BreakdownChartItem {
  label: string;
  count: number;
  percent: number;
}

export interface MonthlyReportChartData {
  topDrugs: TopDrugChartItem[];
  maxTopDrugCount: number;
  topBrands: TopBrandChartItem[];
  maxTopBrandCount: number;
  totalBrandRequests: number;
  totalBrandCount: number;
  totalRequests: number;
  reasonBreakdown: BreakdownChartItem[];
  branchBreakdown: BreakdownChartItem[];
  alternativeBreakdown: {
    yesCount: number;
    noCount: number;
    totalAnswered: number;
    yesPercent: number | null;
    noPercent: number | null;
  };
}

interface MutableBrandBucket {
  brandKey: string;
  brandName: string;
  requestCount: number;
  alternativeAcceptedCount: number;
  alternativeDeclinedCount: number;
  branchMap: Map<string, number>;
  reasonMap: Map<string, number>;
  drugMap: Map<string, number>;
  lastRequestedAt: string;
}

/**
 * Aggregates requests with an explicit requestedBrandText, grouped by normalized
 * brand name and ranked strictly by request count DESC.
 */
export function aggregateBrandsForReport(
  items: RequestInputForAggregation[]
): BrandReportRow[] {
  const map = new Map<string, MutableBrandBucket>();

  for (const item of items) {
    const cleanBrand = (item.requestedBrandText ?? '').trim();
    if (!cleanBrand) continue;

    const brandKey = cleanBrand.toLowerCase();
    const timestamp =
      item.createdAt instanceof Date
        ? item.createdAt.toISOString()
        : new Date(item.createdAt).toISOString();

    const branchLabel = item.branchName.trim() || 'Unknown';
    const reasonLabel = normalizeReasonLabel(item.reason);
    const drugLabel = [
      item.genericName.trim(),
      item.strength?.trim(),
      item.dosageForm?.trim(),
    ]
      .filter(Boolean)
      .join(' ');

    let bucket = map.get(brandKey);
    if (!bucket) {
      bucket = {
        brandKey,
        brandName: cleanBrand,
        requestCount: 0,
        alternativeAcceptedCount: 0,
        alternativeDeclinedCount: 0,
        branchMap: new Map(),
        reasonMap: new Map(),
        drugMap: new Map(),
        lastRequestedAt: timestamp,
      };
      map.set(brandKey, bucket);
    } else if (
      bucket.brandName === bucket.brandName.toLowerCase() &&
      cleanBrand !== cleanBrand.toLowerCase()
    ) {
      bucket.brandName = cleanBrand;
    }

    bucket.requestCount += 1;
    if (timestamp > bucket.lastRequestedAt) {
      bucket.lastRequestedAt = timestamp;
    }

    bucket.branchMap.set(branchLabel, (bucket.branchMap.get(branchLabel) ?? 0) + 1);
    bucket.reasonMap.set(reasonLabel, (bucket.reasonMap.get(reasonLabel) ?? 0) + 1);
    if (drugLabel) {
      bucket.drugMap.set(drugLabel, (bucket.drugMap.get(drugLabel) ?? 0) + 1);
    }

    if (item.alternativeAccepted === true) {
      bucket.alternativeAcceptedCount += 1;
    } else if (item.alternativeAccepted === false) {
      bucket.alternativeDeclinedCount += 1;
    }
  }

  const sortCountsDesc = (entries: Iterable<[string, number]>): LabelCountItem[] =>
    Array.from(entries)
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

  return Array.from(map.values())
    .map((bucket) => ({
      brandKey: bucket.brandKey,
      brandName: bucket.brandName,
      requestCount: bucket.requestCount,
      alternativeAcceptedCount: bucket.alternativeAcceptedCount,
      alternativeDeclinedCount: bucket.alternativeDeclinedCount,
      byBranch: sortCountsDesc(bucket.branchMap.entries()),
      byReason: sortCountsDesc(bucket.reasonMap.entries()),
      byDrug: sortCountsDesc(bucket.drugMap.entries()),
      lastRequestedAt: bucket.lastRequestedAt,
    }))
    .sort((a, b) => {
      if (b.requestCount !== a.requestCount) {
        return b.requestCount - a.requestCount;
      }
      return a.brandName.localeCompare(b.brandName);
    });
}

function synthesizeBrandRowsFromSummary(rows: SummaryReportRow[]): BrandReportRow[] {
  const map = new Map<string, BrandReportRow>();
  for (const row of rows) {
    const drugLabel = [row.genericName, row.strength, row.dosageForm]
      .filter(Boolean)
      .join(' ');
    for (const b of row.byBrand) {
      const cleanBrand = b.brand.trim();
      if (!cleanBrand || cleanBrand === 'Any / Unspecified') continue;
      const key = cleanBrand.toLowerCase();
      const existing = map.get(key);
      if (existing) {
        existing.requestCount += b.count;
        existing.alternativeAcceptedCount += b.alternativeAcceptedYes;
        existing.alternativeDeclinedCount += b.alternativeAcceptedNo;
        if (drugLabel) {
          const drugItem = existing.byDrug.find((d) => d.label === drugLabel);
          if (drugItem) drugItem.count += b.count;
          else existing.byDrug.push({ label: drugLabel, count: b.count });
        }
      } else {
        map.set(key, {
          brandKey: key,
          brandName: cleanBrand,
          requestCount: b.count,
          alternativeAcceptedCount: b.alternativeAcceptedYes,
          alternativeDeclinedCount: b.alternativeAcceptedNo,
          byBranch: [],
          byReason: [],
          byDrug: drugLabel ? [{ label: drugLabel, count: b.count }] : [],
          lastRequestedAt: row.lastRequestedAt,
        });
      }
    }
  }
  return Array.from(map.values())
    .map((b) => ({
      ...b,
      byDrug: [...b.byDrug].sort((x, y) => y.count - x.count || x.label.localeCompare(y.label)),
    }))
    .sort((a, b) => b.requestCount - a.requestCount || a.brandName.localeCompare(b.brandName));
}

export function buildMonthlyReportChartData(
  rows: SummaryReportRow[],
  knownBranchNames: string[] = [],
  brandRows?: BrandReportRow[]
): MonthlyReportChartData {
  const totalRequests = rows.reduce((sum, r) => sum + r.requestCount, 0);

  const topDrugs: TopDrugChartItem[] = rows.slice(0, 10).map((row, idx) => ({
    rank: idx + 1,
    groupKey: row.groupKey,
    genericName: row.genericName,
    spec: [row.strength, row.dosageForm].filter(Boolean).join(' · '),
    requestCount: row.requestCount,
    sharePercent:
      totalRequests > 0 ? Math.round((row.requestCount / totalRequests) * 100) : 0,
    byBranch: row.byBranch,
    byReason: row.byReason,
    topBrands: row.byBrand.slice(0, 3).map((b) => ({ brand: b.brand, count: b.count })),
    alternativeAcceptedCount: row.alternativeAcceptedCount,
    alternativeDeclinedCount: row.alternativeDeclinedCount,
  }));

  const maxTopDrugCount = topDrugs[0]?.requestCount ?? 0;

  const effectiveBrandRows =
    brandRows !== undefined ? brandRows : synthesizeBrandRowsFromSummary(rows);
  const totalBrandRequests = effectiveBrandRows.reduce(
    (sum, b) => sum + b.requestCount,
    0
  );

  const topBrands: TopBrandChartItem[] = effectiveBrandRows
    .slice(0, 10)
    .map((brand, idx) => {
      const primaryDrug = brand.byDrug[0]?.label ?? '';
      const extraDrugs = brand.byDrug.length - 1;
      const linkedDrugSummary = primaryDrug
        ? extraDrugs > 0
          ? `${primaryDrug} (+${extraDrugs} more)`
          : primaryDrug
        : '';

      return {
        rank: idx + 1,
        brandKey: brand.brandKey,
        brandName: brand.brandName,
        linkedDrugSummary,
        requestCount: brand.requestCount,
        sharePercent:
          totalBrandRequests > 0
            ? Math.round((brand.requestCount / totalBrandRequests) * 100)
            : 0,
        byBranch: brand.byBranch,
        byReason: brand.byReason,
        topDrugs: brand.byDrug.slice(0, 3),
        alternativeAcceptedCount: brand.alternativeAcceptedCount,
        alternativeDeclinedCount: brand.alternativeDeclinedCount,
      };
    });

  const maxTopBrandCount = topBrands[0]?.requestCount ?? 0;

  const reasonMap = new Map<string, number>([
    ['Out of stock', 0],
    ['Not stocked', 0],
    ['Brand not available', 0],
  ]);

  const branchMap = new Map<string, number>();
  for (const name of knownBranchNames) {
    if (name.trim()) branchMap.set(name.trim(), 0);
  }

  let yesCount = 0;
  let noCount = 0;

  for (const row of rows) {
    for (const r of row.byReason) {
      const normalized = normalizeReasonLabel(r.label);
      reasonMap.set(normalized, (reasonMap.get(normalized) ?? 0) + r.count);
    }
    for (const b of row.byBranch) {
      branchMap.set(b.label, (branchMap.get(b.label) ?? 0) + b.count);
    }
    yesCount += row.alternativeAcceptedCount;
    noCount += row.alternativeDeclinedCount;
  }

  const reasonBreakdown: BreakdownChartItem[] = Array.from(reasonMap.entries())
    .map(([label, count]) => ({
      label,
      count,
      percent: totalRequests > 0 ? Math.round((count / totalRequests) * 100) : 0,
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

  const branchBreakdown: BreakdownChartItem[] = Array.from(branchMap.entries())
    .map(([label, count]) => ({
      label,
      count,
      percent: totalRequests > 0 ? Math.round((count / totalRequests) * 100) : 0,
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

  const totalAnswered = yesCount + noCount;

  return {
    topDrugs,
    maxTopDrugCount,
    topBrands,
    maxTopBrandCount,
    totalBrandRequests,
    totalBrandCount: effectiveBrandRows.length,
    totalRequests,
    reasonBreakdown,
    branchBreakdown,
    alternativeBreakdown: {
      yesCount,
      noCount,
      totalAnswered,
      yesPercent:
        totalAnswered > 0 ? Math.round((yesCount / totalAnswered) * 100) : null,
      noPercent:
        totalAnswered > 0 ? Math.round((noCount / totalAnswered) * 100) : null,
    },
  };
}

export function buildUnmatchedNafdacBulkItem(
  uploadedName: string
): NafdacBulkMatchItem {
  const clean = uploadedName.replace(/\s+/g, ' ').trim();
  return {
    uploadedName: clean,
    matched: false,
    genericName: clean,
    activeIngredient: clean,
    matchedBrandName: clean,
    strength: null,
    dosageForm: null,
    nafdacRegNo: null,
    source: 'unmatched_fallback',
  };
}

export function resolveBrandAliasForMatchedItem(
  item: Pick<
    NafdacBulkMatchItem,
    'matched' | 'uploadedName' | 'genericName' | 'matchedBrandName'
  >
): string | null {
  const uploadedName = item.uploadedName.replace(/\s+/g, ' ').trim();
  const genericName = item.genericName.replace(/\s+/g, ' ').trim();
  if (item.matched) {
    return uploadedName &&
      uploadedName.toLowerCase() !== genericName.toLowerCase()
      ? uploadedName
      : null;
  }
  return item.matchedBrandName?.replace(/\s+/g, ' ').trim() || uploadedName || null;
}

const SALT_SUFFIX_RE =
  /\b(?:besylate|besilate|hydrochloride|hcl|sodium|potassium|calcium|maleate|tartrate|succinate|fumarate|mesylate|citrate|phosphate|sulfate|sulphate|acetate|nitrate|trihydrate|monohydrate|dihydrate|clavulanate|anhydrous|hemihydrate|propionate|dipropionate|valerate|furoate|acetonide|palmitate|stearate|bromide|chloride|gluconate)\b/gi;

export function normalizeIngredientKey(text: string): string {
  const cleaned = text
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s+(?:and|with)\s+/gi, ';')
    .replace(/[/+&]/g, ';')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return '';

  const parts = cleaned
    .split(/[;,]/)
    .map((part) =>
      part
        .replace(SALT_SUFFIX_RE, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase()
    )
    .filter(Boolean);

  return Array.from(new Set(parts)).sort().join(';');
}




