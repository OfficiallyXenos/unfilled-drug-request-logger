import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockVerifyIdToken,
  mockGetOrCreateUser,
  mockSearchActiveDrugs,
  mockCreateDrugRequest,
  mockGetDrugRequestById,
  mockDeleteDrugRequest,
  mockGetMonthlyReportSummary,
  mockGetRawReportRows,
  mockSearchLocalBrands,
  mockResolveBrandToDrug,
  mockSearchNafdacGreenbookBrands,
  mockSearchOnlineBrands,
  mockMatchDrugNamesAgainstNafdac,
  mockImportMatchedNafdacItems,
} = vi.hoisted(() => ({
  mockVerifyIdToken: vi.fn(),
  mockGetOrCreateUser: vi.fn(),
  mockSearchActiveDrugs: vi.fn(),
  mockCreateDrugRequest: vi.fn(),
  mockGetDrugRequestById: vi.fn(),
  mockDeleteDrugRequest: vi.fn(),
  mockGetMonthlyReportSummary: vi.fn(),
  mockGetRawReportRows: vi.fn(),
  mockSearchLocalBrands: vi.fn(),
  mockResolveBrandToDrug: vi.fn(),
  mockSearchNafdacGreenbookBrands: vi.fn(),
  mockSearchOnlineBrands: vi.fn(),
  mockMatchDrugNamesAgainstNafdac: vi.fn(),
  mockImportMatchedNafdacItems: vi.fn(),
}));

vi.mock('../lib/firebase-admin.ts', () => ({
  adminAuth: {
    verifyIdToken: mockVerifyIdToken,
  },
}));

vi.mock('../lib/brand-lookup.ts', () => ({
  searchNafdacGreenbookBrands: mockSearchNafdacGreenbookBrands,
  searchOnlineBrands: mockSearchOnlineBrands,
}));

vi.mock('../db/repositories.ts', () => ({
  getOrCreateUser: mockGetOrCreateUser,
  listBranches: vi.fn().mockResolvedValue([
    { id: 1, slug: 'awotan', name: 'Awotan' },
    { id: 2, slug: 'alapata', name: 'Alapata' },
  ]),
  searchActiveDrugs: mockSearchActiveDrugs,
  getCatalogGenericNames: vi.fn().mockResolvedValue(['Amlodipine', 'Chloramphenicol', 'Levofloxacin']),
  getOfflineCatalogSnapshot: vi.fn().mockResolvedValue([]),
  searchLocalBrands: mockSearchLocalBrands,
  resolveBrandToDrug: mockResolveBrandToDrug,
  createOrMergeInlineDrug: vi.fn(),
  listCatalogDrugs: vi.fn(),
  createCatalogDrug: vi.fn(),
  updateCatalogDrug: vi.fn(),
  importCatalogSeedRows: vi.fn(),
  matchDrugNamesAgainstNafdacGreenbook: mockMatchDrugNamesAgainstNafdac,
  importMatchedNafdacCatalogItems: mockImportMatchedNafdacItems,
  createDrugRequest: mockCreateDrugRequest,
  listRecentRequests: vi.fn().mockResolvedValue([]),
  getDrugRequestById: mockGetDrugRequestById,
  updateDrugRequest: vi.fn(),
  deleteDrugRequest: mockDeleteDrugRequest,
  getMonthlyReportSummary: mockGetMonthlyReportSummary,
  getRawReportRows: mockGetRawReportRows,
  listAllUsers: vi.fn().mockResolvedValue([]),
  updateUserRole: vi.fn(),
}));

import { createApp } from '../../server.ts';
import {
  clearSavedBranch,
  getOrCreateTerminalId,
  getSavedBranch,
  saveBranch,
} from '../lib/branch-storage.ts';
import {
  cacheCatalogDrugs,
  enqueueOfflineRequest,
  getQueuedRequests,
  normalizeStaleQueuedRequests,
  OFFLINE_QUEUE_STORAGE_KEY,
  runOfflineSync,
  searchOfflineCatalog,
} from '../lib/offline-queue.ts';
import { ApiError } from '../lib/api.ts';
import {
  aggregateBrandsForReport,
  aggregateRequestsForReport,
  buildMonthlyReportChartData,
  escapeCsvCell,
  formatRawRequestsCsv,
  formatSummaryReportCsv,
  parseBulkDrugNamesInput,
  parseCatalogSeedCsv,
  type RequestInputForAggregation,
} from '../lib/reports.ts';
import {
  getLagosDayBounds,
  getLagosMonthBounds,
  inferStrengthAndFormFromBrands,
} from '../lib/time.ts';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

describe('Branch persistence (localStorage)', () => {
  it('saves, reads, and clears selected branch cleanly', () => {
    const storage = createMemoryStorage();
    expect(getSavedBranch(storage)).toBeNull();

    saveBranch({ id: 1, slug: 'awotan', name: 'Awotan' }, storage);
    expect(getSavedBranch(storage)).toEqual({
      id: 1,
      slug: 'awotan',
      name: 'Awotan',
    });

    saveBranch({ id: 2, slug: 'alapata', name: 'Alapata' }, storage);
    expect(getSavedBranch(storage)?.name).toBe('Alapata');

    clearSavedBranch(storage);
    expect(getSavedBranch(storage)).toBeNull();
  });

  it('returns null safely when localStorage contains malformed JSON', () => {
    const storage = createMemoryStorage();
    storage.setItem('minarets_active_branch_v1', '{bad-json');
    expect(getSavedBranch(storage)).toBeNull();
  });

  it('creates and reuses an anonymous terminal ID without Google sign-in', () => {
    const storage = createMemoryStorage();
    const id1 = getOrCreateTerminalId(storage);
    const id2 = getOrCreateTerminalId(storage);
    expect(id1).toMatch(/^term-/);
    expect(id2).toBe(id1);
  });
});

describe('Report aggregation, Africa/Lagos bounds, and CSV formatting', () => {
  it('groups by generic + strength + dosage form and ranks strictly by request count, not quantity', () => {
    const rows = aggregateRequestsForReport([
      {
        id: 1,
        branchName: 'Awotan',
        genericName: 'Paracetamol',
        strength: '500mg',
        dosageForm: 'Tablet',
        activeIngredient: 'Paracetamol',
        requestedBrandText: 'Panadol',
        reason: 'Brand not available',
        alternativeAccepted: true,
        quantityRequested: 2,
        createdAt: '2026-12-01T10:00:00.000Z',
      },
      {
        id: 2,
        branchName: 'Alapata',
        genericName: 'Paracetamol',
        strength: '500mg',
        dosageForm: 'Tablet',
        activeIngredient: 'Paracetamol',
        requestedBrandText: 'panadol ',
        reason: 'Brand not available',
        alternativeAccepted: false,
        quantityRequested: null,
        createdAt: '2026-12-02T12:00:00.000Z',
      },
      {
        id: 3,
        branchName: 'Awotan',
        genericName: 'Paracetamol',
        strength: '500mg',
        dosageForm: 'Tablet',
        activeIngredient: 'Paracetamol',
        requestedBrandText: null,
        reason: 'Out of stock',
        alternativeAccepted: null,
        quantityRequested: 1,
        createdAt: '2026-12-03T12:00:00.000Z',
      },
      {
        id: 4,
        branchName: 'Awotan',
        genericName: 'Amoxicillin',
        strength: '500mg',
        dosageForm: 'Capsule',
        activeIngredient: 'Amoxicillin',
        requestedBrandText: null,
        reason: 'Not stocked',
        alternativeAccepted: null,
        quantityRequested: 60,
        createdAt: '2026-12-03T09:00:00.000Z',
      },
      {
        id: 5,
        branchName: 'Alapata',
        genericName: 'Amoxicillin',
        strength: '250mg/5ml',
        dosageForm: 'Suspension',
        activeIngredient: 'Amoxicillin',
        requestedBrandText: null,
        reason: 'Out of stock',
        alternativeAccepted: null,
        quantityRequested: null,
        createdAt: '2026-12-04T09:00:00.000Z',
      },
    ]);

    expect(rows).toHaveLength(3);
    // Ranked strictly by requestCount DESC (3 requests beats 1 request of qty 60)
    expect(rows[0].genericName).toBe('Paracetamol');
    expect(rows[0].strength).toBe('500mg');
    expect(rows[0].dosageForm).toBe('Tablet');
    expect(rows[0].requestCount).toBe(3);
    expect(rows[0].totalQuantity).toBe(3);
    expect(rows[0].entriesWithoutQuantity).toBe(1);
    expect(rows[0].brandRequestCount).toBe(2);
    expect(rows[0].alternativeAcceptedCount).toBe(1);
    expect(rows[0].alternativeDeclinedCount).toBe(1);
    expect(rows[0].byBrand[0]).toEqual({
      brand: 'Panadol',
      count: 2,
      alternativeAcceptedYes: 1,
      alternativeAcceptedNo: 1,
    });
    expect(rows[0].byBranch).toEqual([
      { label: 'Awotan', count: 2 },
      { label: 'Alapata', count: 1 },
    ]);
    expect(rows[0].byReason).toEqual([
      { label: 'Brand not available', count: 2 },
      { label: 'Out of stock', count: 1 },
    ]);

    // Amoxicillin 500mg Capsule (qty 60) and 250mg/5ml Suspension are separate groups
    const amoxSpecs = rows.slice(1).map((r) => `${r.genericName} ${r.strength} ${r.dosageForm}`);
    expect(amoxSpecs).toContain('Amoxicillin 500mg Capsule');
    expect(amoxSpecs).toContain('Amoxicillin 250mg/5ml Suspension');
  });

  it('computes Africa/Lagos day/month bounds and infers strength/dosage form cleanly', () => {
    const dayBounds = getLagosDayBounds('2026-12-08');
    expect(dayBounds.fromDate.toISOString()).toBe('2026-12-07T23:00:00.000Z');
    expect(dayBounds.toDate.toISOString()).toBe('2026-12-08T22:59:59.999Z');

    const monthBounds = getLagosMonthBounds('2026-02');
    expect(monthBounds.fromStr).toBe('2026-02-01');
    expect(monthBounds.toStr).toBe('2026-02-28');

    expect(
      inferStrengthAndFormFromBrands(['Augmentin 625mg Tablets', 'Amoksiklav 625mg Tablet'])
    ).toEqual({
      strength: '625mg',
      dosageForm: 'Tablet',
    });
  });

  it('escapes formula injection and formats updated summary and raw CSVs', () => {
    expect(escapeCsvCell('=CMD()')).toBe("'=CMD()");
    expect(escapeCsvCell('Amoxicillin, 500mg')).toBe('"Amoxicillin, 500mg"');

    const summaryCsv = formatSummaryReportCsv([
      {
        groupKey: 'paracetamol::500mg::tablet',
        genericName: 'Paracetamol',
        strength: '500mg',
        dosageForm: 'Tablet',
        activeIngredient: 'Paracetamol',
        requestCount: 4,
        totalQuantity: 10,
        entriesWithoutQuantity: 1,
        brandRequestCount: 2,
        alternativeAcceptedCount: 1,
        alternativeDeclinedCount: 1,
        byBrand: [{ brand: 'Panadol', count: 2, alternativeAcceptedYes: 1, alternativeAcceptedNo: 1 }],
        byReason: [{ label: 'Out of stock', count: 2 }, { label: 'Brand not available', count: 2 }],
        byBranch: [{ label: 'Awotan', count: 4 }],
        lastRequestedAt: '2026-12-05T14:00:00.000Z',
      },
    ]);
    expect(summaryCsv).toContain(
      'Rank,Generic Name,Strength,Dosage Form,Active Ingredient,Request Count,Total Quantity,Entries Without Quantity'
    );
    expect(summaryCsv).toContain(
      '1,Paracetamol,500mg,Tablet,Paracetamol,4,10,1,Awotan: 4,Out of stock: 2; Brand not available: 2,Panadol: 2,2,1,1,'
    );

    const rawCsv = formatRawRequestsCsv([
      {
        id: 7,
        createdAt: '2026-12-05T14:00:00.000Z',
        branchName: 'Awotan',
        genericName: 'Paracetamol',
        strength: '500mg',
        dosageForm: 'Tablet',
        activeIngredient: 'Paracetamol',
        requestedBrandText: 'Emzor Paracetamol',
        reason: 'Brand not available',
        alternativeAccepted: true,
        quantityRequested: 2,
        notes: 'Pack of 12',
        editedByLabel: null,
        lastEditedAt: null,
      },
    ]);
    expect(rawCsv).toContain('Timestamp (Africa/Lagos),Branch,Generic Name,Strength,Dosage Form');
    expect(rawCsv).toContain('Awotan,Paracetamol,500mg,Tablet,Paracetamol,Brand not available,Emzor Paracetamol,Yes,2,Pack of 12');
  });

  it('parses catalog seed CSV rows with semicolon-delimited brands', () => {
    const parsed = parseCatalogSeedCsv(
      `generic_name,active_ingredient,brands\nParacetamol,Paracetamol,Panadol;Emzor Paracetamol\nAmoxicillin,Amoxicillin,Amoxil|Augmentin`
    );
    expect(parsed).toEqual([
      {
        genericName: 'Paracetamol',
        activeIngredient: 'Paracetamol',
        brands: ['Panadol', 'Emzor Paracetamol'],
      },
      {
        genericName: 'Amoxicillin',
        activeIngredient: 'Amoxicillin',
        brands: ['Amoxil', 'Augmentin'],
      },
    ]);
  });
});

describe('API routes: autocomplete, request submission, and report export', () => {
  let baseUrl = '';
  let closeServer: () => Promise<void>;

  beforeAll(async () => {
    const app = createApp();
    await new Promise<void>((resolve) => {
      const server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        closeServer = () =>
          new Promise<void>((res) => server.close(() => res()));
        resolve();
      });
    });
  });

  afterAll(async () => {
    if (closeServer) {
      await closeServer();
    }
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockVerifyIdToken.mockResolvedValue({
      uid: 'uid-awotan-1',
      email: 'awotan@minarets.local',
      name: 'Awotan Terminal',
    });
    mockGetOrCreateUser.mockResolvedValue({
      id: 1,
      uid: 'uid-awotan-1',
      email: 'awotan@minarets.local',
      displayName: 'Awotan Terminal',
      role: 'pharmacist',
    });
  });

  it('allows branch-terminal access without Google sign-in while still rejecting invalid Bearer tokens', async () => {
    mockSearchActiveDrugs.mockResolvedValue([]);

    const branchesRes = await fetch(`${baseUrl}/api/branches`);
    expect(branchesRes.status).toBe(200);
    const branchesBody = await branchesRes.json();
    expect(branchesBody.branches.map((b: { name: string }) => b.name)).toEqual([
      'Awotan',
      'Alapata',
    ]);

    const searchRes = await fetch(`${baseUrl}/api/drugs/search?q=para`, {
      headers: { 'X-Terminal-Id': 'term-awotan-01' },
    });
    expect(searchRes.status).toBe(200);

    mockVerifyIdToken.mockRejectedValueOnce(new Error('Invalid token'));
    const badTokenRes = await fetch(`${baseUrl}/api/drugs/search?q=para`, {
      headers: { Authorization: 'Bearer invalid-token' },
    });
    expect(badTokenRes.status).toBe(401);
  });

  it('returns autocomplete matches when query has 2+ characters and empty array for <2 chars', async () => {
    mockSearchActiveDrugs.mockResolvedValue([
      {
        id: 10,
        genericName: 'Paracetamol',
        activeIngredient: 'Paracetamol',
        brands: ['Panadol', 'Emzor Paracetamol'],
        source: 'nafdac_greenbook',
        active: true,
      },
    ]);

    const shortRes = await fetch(`${baseUrl}/api/drugs/search?q=p`, {
      headers: { Authorization: 'Bearer valid-token' },
    });
    expect(shortRes.status).toBe(200);
    expect(await shortRes.json()).toEqual({ drugs: [] });
    expect(mockSearchActiveDrugs).not.toHaveBeenCalled();

    const res = await fetch(`${baseUrl}/api/drugs/search?q=para`, {
      headers: { Authorization: 'Bearer valid-token' },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.drugs).toHaveLength(1);
    expect(body.drugs[0].genericName).toBe('Paracetamol');
    expect(mockSearchActiveDrugs).toHaveBeenCalledWith('para', 15);
  });

  it('validates Brand not available alternative choice and allows pharmacists to delete own entries', async () => {
    mockCreateDrugRequest.mockResolvedValue({
      id: 42,
      branchId: 1,
      branchName: 'Awotan',
      drugId: 10,
      genericName: 'Paracetamol',
      strength: '500mg',
      dosageForm: 'Tablet',
      activeIngredient: 'Paracetamol',
      requestedBrandText: 'Emzor Paracetamol',
      reason: 'Brand not available',
      alternativeAccepted: true,
      quantityRequested: 2,
      notes: '500mg pack',
      createdByUid: 'uid-awotan-1',
      createdAt: '2026-12-07T10:00:00.000Z',
    });

    const badRes = await fetch(`${baseUrl}/api/requests`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer valid-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        branchId: 1,
        drugId: 10,
        reason: 'InvalidReason',
      }),
    });
    expect(badRes.status).toBe(400);

    // Missing alternativeAccepted must fail validation for any reason
    const missingAltRes = await fetch(`${baseUrl}/api/requests`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer valid-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        branchId: 1,
        drugId: 10,
        reason: 'Out of stock',
      }),
    });
    expect(missingAltRes.status).toBe(400);

    const res = await fetch(`${baseUrl}/api/requests`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer valid-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        branchId: 1,
        drugId: 10,
        strength: '500mg',
        dosageForm: 'Tablet',
        requestedBrandText: 'Emzor Paracetamol',
        reason: 'Brand not available',
        alternativeAccepted: true,
        quantityRequested: 2,
        notes: '500mg pack',
      }),
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.request.branchName).toBe('Awotan');
    expect(body.request.reason).toBe('Brand not available');
    expect(body.request.alternativeAccepted).toBe(true);

    // Owner pharmacist can delete their own entry; non-owner pharmacist receives 403
    mockGetDrugRequestById.mockResolvedValueOnce({
      id: 42,
      createdByUid: 'uid-awotan-1',
    });
    mockDeleteDrugRequest.mockResolvedValueOnce({ id: 42 });
    const delOwnRes = await fetch(`${baseUrl}/api/requests/42`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer valid-token' },
    });
    expect(delOwnRes.status).toBe(200);

    mockGetDrugRequestById.mockResolvedValueOnce({
      id: 43,
      createdByUid: 'uid-other-branch',
    });
    const delOtherRes = await fetch(`${baseUrl}/api/requests/43`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer valid-token' },
    });
    expect(delOtherRes.status).toBe(403);
  });

  it('exports summary CSV matching active month, branch, and reason filters', async () => {
    mockGetMonthlyReportSummary.mockResolvedValue({
      rows: [
        {
          groupKey: 'paracetamol::500mg::tablet',
          genericName: 'Paracetamol',
          strength: '500mg',
          dosageForm: 'Tablet',
          activeIngredient: 'Paracetamol',
          requestCount: 3,
          totalQuantity: 5,
          entriesWithoutQuantity: 1,
          brandRequestCount: 3,
          alternativeAcceptedCount: 2,
          alternativeDeclinedCount: 1,
          byBrand: [{ brand: 'Panadol', count: 3, alternativeAcceptedYes: 2, alternativeAcceptedNo: 1 }],
          byReason: [{ label: 'Brand not available', count: 3 }],
          byBranch: [{ label: 'Awotan', count: 3 }],
          lastRequestedAt: '2026-12-07T09:00:00.000Z',
        },
      ],
      totalRequests: 3,
      uniqueDrugs: 1,
      totalQuantity: 5,
      entriesWithoutQuantity: 1,
      brandRequestCount: 3,
      alternativeAcceptedCount: 2,
      topReason: 'Brand not available',
    });

    const res = await fetch(
      `${baseUrl}/api/reports/export/summary.csv?month=2026-12&branchId=1&reason=Brand%20not%20available`,
      { headers: { Authorization: 'Bearer valid-token' } }
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/csv');
    const csv = await res.text();
    expect(csv).toContain('1,Paracetamol,500mg,Tablet,Paracetamol,3,5,1,Awotan: 3,Brand not available: 3,Panadol: 3,3,2,1,');
    expect(mockGetMonthlyReportSummary).toHaveBeenCalledWith(
      expect.objectContaining({
        branchId: 1,
        reason: 'Brand not available',
      })
    );
  });

  it('searches brands in tiers (catalog -> NAFDAC Greenbook -> online) and resolves selected brand to its drug', async () => {
    // Tier 1: Found in internal catalog -> stops without querying NAFDAC or online sources
    mockSearchLocalBrands.mockResolvedValue([
      {
        brandName: 'Lonart DS Tablets',
        genericName: 'Artemether; Lumefantrine',
        activeIngredient: 'Artemether; Lumefantrine',
        drugId: 55,
        source: 'catalog',
      },
    ]);
    mockSearchNafdacGreenbookBrands.mockResolvedValue([
      {
        brandName: 'Lonart Dispersible Tablets',
        genericName: 'Artemether; Lumefantrine',
        activeIngredient: 'Artemether; Lumefantrine',
        strength: '20 mg; 120 mg',
        source: 'nafdac_greenbook',
      },
    ]);
    mockSearchOnlineBrands.mockResolvedValue([]);

    const tier1Res = await fetch(`${baseUrl}/api/brands/search?q=lonart`, {
      headers: { Authorization: 'Bearer valid-token' },
    });
    expect(tier1Res.status).toBe(200);
    const tier1Body = await tier1Res.json();
    expect(tier1Body.suggestions).toHaveLength(1);
    expect(tier1Body.suggestions[0].brandName).toBe('Lonart DS Tablets');
    expect(tier1Body.suggestions[0].source).toBe('catalog');
    expect(mockSearchNafdacGreenbookBrands).not.toHaveBeenCalled();
    expect(mockSearchOnlineBrands).not.toHaveBeenCalled();

    // Tier 2: Not in catalog -> searches NAFDAC Greenbook and stops without calling online sources
    mockSearchLocalBrands.mockResolvedValue([]);
    const tier2Res = await fetch(`${baseUrl}/api/brands/search?q=lonart%20dispersible`, {
      headers: { Authorization: 'Bearer valid-token' },
    });
    expect(tier2Res.status).toBe(200);
    const tier2Body = await tier2Res.json();
    expect(tier2Body.suggestions).toHaveLength(1);
    expect(tier2Body.suggestions[0].brandName).toBe('Lonart Dispersible Tablets');
    expect(tier2Body.suggestions[0].source).toBe('nafdac_greenbook');
    expect(mockSearchNafdacGreenbookBrands).toHaveBeenCalledTimes(1);
    expect(mockSearchOnlineBrands).not.toHaveBeenCalled();

    // Tier 3: Not in catalog or NAFDAC -> searches online sources with skipNafdac: true
    mockSearchNafdacGreenbookBrands.mockResolvedValue([]);
    mockSearchOnlineBrands.mockResolvedValue([
      {
        brandName: 'Wellman Original Tablets',
        genericName: 'Multivitamin & Mineral Supplement (Men)',
        activeIngredient: 'Multivitamins; Minerals',
        source: 'vitabiotics',
      },
    ]);
    const tier3Res = await fetch(`${baseUrl}/api/brands/search?q=wellman`, {
      headers: { Authorization: 'Bearer valid-token' },
    });
    expect(tier3Res.status).toBe(200);
    const tier3Body = await tier3Res.json();
    expect(tier3Body.suggestions).toHaveLength(1);
    expect(tier3Body.suggestions[0].source).toBe('vitabiotics');
    expect(mockSearchOnlineBrands).toHaveBeenCalledWith(
      'wellman',
      12,
      ['Amlodipine', 'Chloramphenicol', 'Levofloxacin'],
      { skipNafdac: true }
    );

    mockResolveBrandToDrug.mockResolvedValue({
      brandName: 'Lonart Dispersible Tablets',
      drug: {
        id: 55,
        genericName: 'Artemether; Lumefantrine',
        activeIngredient: 'Artemether; Lumefantrine',
        brands: ['Lonart DS Tablets', 'Lonart Dispersible Tablets'],
        source: 'nafdac_greenbook',
        active: true,
      },
    });

    const resolveRes = await fetch(`${baseUrl}/api/brands/resolve`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer valid-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        brandName: 'Lonart Dispersible Tablets',
        activeIngredient: 'Artemether; Lumefantrine',
        drugId: 55,
      }),
    });
    expect(resolveRes.status).toBe(200);
    const resolvedBody = await resolveRes.json();
    expect(resolvedBody.drug.genericName).toBe('Artemether; Lumefantrine');
    expect(resolvedBody.brandName).toBe('Lonart Dispersible Tablets');
  });

  it('forwards genericName when resolving web-scraped supplement brands like Reload 50+ or Wellman', async () => {
    mockResolveBrandToDrug.mockResolvedValue({
      brandName: "Reload Men's 50+ Formula Tablets x 90",
      drug: {
        id: 1099,
        genericName: 'Multivitamin & Mineral Supplement (Men 50+)',
        activeIngredient: 'Multivitamins; Minerals; Saw Palmetto; Lutein; Lycopene',
        brands: ["Reload Men's 50+ Formula Tablets x 90"],
        source: 'manual',
        active: true,
      },
    });

    const res = await fetch(`${baseUrl}/api/brands/resolve`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer valid-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        brandName: "Reload Men's 50+ Formula Tablets x 90",
        genericName: 'Multivitamin & Mineral Supplement (Men 50+)',
        activeIngredient: 'Multivitamins; Minerals; Saw Palmetto; Lutein; Lycopene',
      }),
    });

    expect(res.status).toBe(200);
    expect(mockResolveBrandToDrug).toHaveBeenCalledWith({
      brandName: "Reload Men's 50+ Formula Tablets x 90",
      genericName: 'Multivitamin & Mineral Supplement (Men 50+)',
      activeIngredient: 'Multivitamins; Minerals; Saw Palmetto; Lutein; Lycopene',
    });
    const body = await res.json();
    expect(body.drug.genericName).toBe('Multivitamin & Mineral Supplement (Men 50+)');
  });

  it('requires admin role for /api/catalog/match-nafdac and /api/catalog/import-matched', async () => {
    mockVerifyIdToken.mockResolvedValue({
      uid: 'staff-uid',
      email: 'staff@minarets.ng',
      name: 'Staff',
    });
    mockGetOrCreateUser.mockResolvedValue({
      id: 2,
      uid: 'staff-uid',
      email: 'staff@minarets.ng',
      displayName: 'Staff',
      role: 'pharmacist',
    });

    const staffRes = await fetch(`${baseUrl}/api/catalog/match-nafdac`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer valid-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ names: ['Augmentin 625mg'] }),
    });
    expect(staffRes.status).toBe(403);

    mockGetOrCreateUser.mockResolvedValue({
      id: 1,
      uid: 'admin-uid',
      email: 'admin@minarets.ng',
      displayName: 'Admin',
      role: 'admin',
    });
    const matchedItems = [
      {
        uploadedName: 'Lonart DS',
        matched: true,
        genericName: 'Artemether; Lumefantrine',
        activeIngredient: 'Artemether; Lumefantrine',
        matchedBrandName: 'Lonart Dispersible Tablets',
        strength: '20 mg; 120 mg',
        dosageForm: 'Dispersible tablet',
        nafdacRegNo: 'A4-1234',
        source: 'nafdac_greenbook' as const,
      },
      {
        uploadedName: 'Wellman Original',
        matched: false,
        genericName: 'Wellman Original',
        activeIngredient: 'Wellman Original',
        matchedBrandName: null,
        strength: null,
        dosageForm: null,
        nafdacRegNo: null,
        source: 'unmatched_fallback' as const,
      },
    ];
    mockMatchDrugNamesAgainstNafdac.mockResolvedValue(matchedItems);
    mockImportMatchedNafdacItems.mockResolvedValue({
      inserted: 1,
      updated: 1,
      skipped: 0,
      matchedCount: 1,
      fallbackCount: 1,
    });

    const matchRes = await fetch(`${baseUrl}/api/catalog/match-nafdac`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer valid-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ names: ['Lonart DS', 'Wellman Original'] }),
    });
    expect(matchRes.status).toBe(200);
    const matchBody = await matchRes.json();
    expect(matchBody.items).toHaveLength(2);
    expect(matchBody.items[0].genericName).toBe('Artemether; Lumefantrine');
    expect(matchBody.items[1].genericName).toBe('Wellman Original');

    const importRes = await fetch(`${baseUrl}/api/catalog/import-matched`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer valid-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ items: matchedItems }),
    });
    expect(importRes.status).toBe(200);
    const importBody = await importRes.json();
    expect(importBody.summary).toEqual({
      inserted: 1,
      updated: 1,
      skipped: 0,
      matchedCount: 1,
      fallbackCount: 1,
    });
  });

  it('POST /api/catalog/import-matched accepts edited drug specifications longer than 80 characters', async () => {
    mockVerifyIdToken.mockResolvedValue({
      uid: 'admin-uid',
      email: 'admin@minarets.ng',
      name: 'Admin',
    });
    mockGetOrCreateUser.mockResolvedValue({
      id: 1,
      uid: 'admin-uid',
      email: 'admin@minarets.ng',
      displayName: 'Admin',
      role: 'admin',
    });
    mockImportMatchedNafdacItems.mockResolvedValue({
      inserted: 1,
      updated: 0,
      skipped: 0,
      matchedCount: 1,
      fallbackCount: 0,
    });

    const longStrength =
      'Vitamin A 800mcg; Vitamin D3 10mcg; Vitamin E 15mg; Vitamin C 60mg; Thiamin 12mg; Riboflavin 5mg; Niacin 20mg';
    const longDosageForm =
      'Film-coated sustained-release tablet with blister pack and outer protective carton packaging';
    const longRegNo =
      'NAFDAC-REG-2026-MULTI-VITAMIN-COMBINATION-EXTENDED-REFERENCE-NUMBER-00112233445566778899';
    const longGeneric =
      'Multivitamin + Minerals + Amino Acids + Coenzyme Q10 + Siberian Ginseng + L-Carnitine Supplement';
    const longActive =
      'Retinol; Cholecalciferol; Alpha-Tocopherol; Ascorbic Acid; Thiamine Mononitrate; Riboflavin; Nicotinamide; Pyridoxine Hydrochloride; Folic Acid; Cyanocobalamin; Biotin; Pantothenic Acid; Iron; Zinc; Copper; Manganese; Selenium; Chromium; Iodine; Magnesium; Betacarotene; L-Carnitine Tartrate; Coenzyme Q10';

    const res = await fetch(`${baseUrl}/api/catalog/import-matched`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer valid-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        items: [
          {
            uploadedName: 'Wellman Original Tablets',
            matched: true,
            genericName: longGeneric,
            activeIngredient: longActive,
            matchedBrandName: 'Wellman Original Film-Coated Multivitamin Tablets',
            strength: longStrength,
            dosageForm: longDosageForm,
            nafdacRegNo: longRegNo,
            source: 'nafdac_greenbook',
          },
        ],
      }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.summary.inserted).toBe(1);
    expect(mockImportMatchedNafdacItems).toHaveBeenCalledWith([
      expect.objectContaining({
        genericName: longGeneric,
        activeIngredient: longActive,
        strength: longStrength,
        dosageForm: longDosageForm,
        nafdacRegNo: longRegNo,
      }),
    ]);
  });
});

describe('Online pharmacy & supplement product inference', () => {
  it('extracts 50+ men supplement class and key actives for Wellman and Reload', async () => {
    const actual = await vi.importActual<typeof import('../lib/brand-lookup.ts')>(
      '../lib/brand-lookup.ts'
    );

    const reloadDetails = actual.inferPharmacyProductDetails({
      title: "Reload Men's 50+ Formula Tablets x 90",
      productType: 'Vitamins',
      tags: ['multivitamins', 'supplements'],
      bodyText:
        'Provides Saw palmetto for prostate health, Lutein for eye health, Alpha Lipoic acid, Resveratrol and Lycopene.',
    });
    expect(reloadDetails.genericName).toBe('Multivitamin & Mineral Supplement (Men 50+)');
    expect(reloadDetails.activeIngredient).toContain('Saw Palmetto');
    expect(reloadDetails.activeIngredient).toContain('Lutein');
    expect(reloadDetails.dosageForm).toBe('Tablet');

    const wellmanDetails = actual.inferPharmacyProductDetails({
      title: 'Wellman 50+ Tablets x 30',
      productType: 'Vitamins',
      tags: ['vitabiotics', 'multivitamins'],
      bodyText: 'Comprehensive multivitamin with Co-Q10, Siberian Ginseng, L-Carnitine, and Zinc.',
    });
    expect(wellmanDetails.genericName).toBe('Multivitamin & Mineral Supplement (Men 50+)');
    expect(wellmanDetails.activeIngredient).toContain('Siberian Ginseng');
    expect(wellmanDetails.dosageForm).toBe('Tablet');
  });

  it('extracts only the clean generic drug name from branded products like Teva Amlodipine', async () => {
    const actual = await vi.importActual<typeof import('../lib/brand-lookup.ts')>(
      '../lib/brand-lookup.ts'
    );

    const tevaAmlodipine = actual.inferPharmacyProductDetails({
      title: 'Teva Amlodipine 10mg x28',
      productType: 'Antihypertensive',
      vendor: 'HealthPlus Pharmacy',
      bodyText: 'Amlodipine 10mg tablets for blood pressure management.',
    });
    expect(tevaAmlodipine.genericName).toBe('Amlodipine');
    expect(tevaAmlodipine.activeIngredient).toBe('Amlodipine');
    expect(tevaAmlodipine.strength).toBe('10mg');

    const norvasc = actual.inferPharmacyProductDetails({
      title: 'Norvasc (Amlodipine) 10mg Blister x100',
      productType: 'Hypertension',
      vendor: 'Pfizer',
      bodyText: '',
    });
    expect(norvasc.genericName).toBe('Amlodipine');
    expect(norvasc.activeIngredient).toBe('Amlodipine');

    const tavanic = actual.inferPharmacyProductDetails({
      title: 'Tavanic (Levofloxacin) 500mg Tabs x5',
      productType: 'Infections',
      vendor: 'Sanofi',
      bodyText: 'Store away from sunlight. Shop vitamins and antibiotics online.',
    });
    expect(tavanic.genericName).toBe('Levofloxacin');
    expect(tavanic.activeIngredient).toBe('Levofloxacin');
    expect(tavanic.dosageForm).toBe('Tablet');

    const eyeDrops = actual.inferPharmacyProductDetails({
      title: 'Chloramphenicol MCA Eye Drops 10 ml',
      productType: 'eye-ear-care',
      vendor: 'MCA',
      bodyText: '',
    });
    expect(eyeDrops.genericName).toBe('Chloramphenicol');
    expect(eyeDrops.dosageForm).toBe('Drops');
  });
});

describe('Idempotent request submission & offline inline drugs', () => {
  let baseUrl = '';
  let closeServer: () => Promise<void>;

  beforeAll(async () => {
    const app = createApp();
    await new Promise<void>((resolve) => {
      const server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        closeServer = () =>
          new Promise<void>((res) => server.close(() => res()));
        resolve();
      });
    });
  });

  afterAll(async () => {
    if (closeServer) {
      await closeServer();
    }
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockVerifyIdToken.mockResolvedValue({
      uid: 'uid-awotan-1',
      email: 'awotan@minarets.local',
      name: 'Awotan Terminal',
    });
    mockGetOrCreateUser.mockResolvedValue({
      id: 1,
      uid: 'uid-awotan-1',
      email: 'awotan@minarets.local',
      displayName: 'Awotan Terminal',
      role: 'pharmacist',
    });
  });

  it('returns 200 when a retried clientRequestId was already saved (deduplicated) and forwards offline inlineDrug', async () => {
    const clientRequestId = 'offline-uuid-1234-5678';
    const clientCreatedAt = new Date(Date.now() - 60_000).toISOString();

    mockCreateDrugRequest
      .mockResolvedValueOnce({
        id: 101,
        branchId: 1,
        branchName: 'Awotan',
        drugId: 77,
        genericName: 'Wellman Original',
        activeIngredient: 'Multivitamins; Minerals',
        requestedBrandText: 'Wellman Original Tablets',
        reason: 'Not stocked',
        notes: 'Logged offline',
        createdByUid: 'uid-awotan-1',
        createdAt: clientCreatedAt,
        deduplicated: false,
      })
      .mockResolvedValueOnce({
        id: 101,
        branchId: 1,
        branchName: 'Awotan',
        drugId: 77,
        genericName: 'Wellman Original',
        activeIngredient: 'Multivitamins; Minerals',
        requestedBrandText: 'Wellman Original Tablets',
        reason: 'Not stocked',
        notes: 'Logged offline',
        createdByUid: 'uid-awotan-1',
        createdAt: clientCreatedAt,
        deduplicated: true,
      });

    const payload = {
      branchId: 1,
      drugId: -1700000001,
      inlineDrug: {
        genericName: 'Wellman Original',
        activeIngredient: 'Multivitamins; Minerals',
        brand: 'Wellman Original Tablets',
      },
      requestedBrandText: 'Wellman Original Tablets',
      reason: 'Not stocked',
      alternativeAccepted: false,
      notes: 'Logged offline',
      clientRequestId,
      clientCreatedAt,
    };

    const firstRes = await fetch(`${baseUrl}/api/requests`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer valid-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    expect(firstRes.status).toBe(201);
    const firstBody = await firstRes.json();
    expect(firstBody.deduplicated).toBe(false);
    expect(mockCreateDrugRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        drugId: -1700000001,
        clientRequestId,
        inlineDrug: payload.inlineDrug,
      })
    );

    const retryRes = await fetch(`${baseUrl}/api/requests`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer valid-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    expect(retryRes.status).toBe(200);
    const retryBody = await retryRes.json();
    expect(retryBody.deduplicated).toBe(true);
    expect(retryBody.request.id).toBe(101);
  });
});

describe('Offline queue persistence, catalog fallback, and auto-sync mutex', () => {
  it('persists queued entries across browser reloads and prevents duplicate clientRequestIds', () => {
    const storage = createMemoryStorage();
    const baseEntry = {
      clientRequestId: 'req-abc-1234',
      branchId: 1,
      branchName: 'Awotan',
      drugId: 10,
      genericName: 'Paracetamol',
      activeIngredient: 'Paracetamol',
      requestedBrandText: 'Panadol',
      reason: 'Out of stock' as const,
      notes: 'Connection dropped',
      createdByLabel: 'Pharmacist A',
      queuedAt: '2026-12-07T12:00:00.000Z',
    };

    enqueueOfflineRequest(baseEntry, storage);
    enqueueOfflineRequest(baseEntry, storage);

    const loaded = getQueuedRequests(storage);
    expect(loaded).toHaveLength(1);
    expect(loaded[0].status).toBe('pending');
    expect(loaded[0].clientRequestId).toBe('req-abc-1234');

    // Simulate page close mid-sync leaving item marked 'syncing'
    storage.setItem(
      OFFLINE_QUEUE_STORAGE_KEY,
      JSON.stringify([{ ...loaded[0], status: 'syncing' }])
    );
    const recovered = normalizeStaleQueuedRequests(storage);
    expect(recovered[0].status).toBe('pending');
  });

  it('searches the cached catalog offline by generic name and active ingredient only', () => {
    const storage = createMemoryStorage();
    cacheCatalogDrugs(
      [
        {
          id: 1,
          genericName: 'Co-artemether',
          activeIngredient: 'Artemether; Lumefantrine',
          brands: ['Lonart DS', 'Coartem'],
          source: 'nafdac_greenbook',
          active: true,
        },
        {
          id: 2,
          genericName: 'Amoxicillin',
          activeIngredient: 'Amoxicillin Trihydrate',
          brands: ['Augmentin', 'Amoxil'],
          source: 'nafdac_greenbook',
          active: false,
        },
      ],
      storage
    );

    const byGeneric = searchOfflineCatalog('co-artem', 10, storage);
    expect(byGeneric).toHaveLength(1);
    expect(byGeneric[0].genericName).toBe('Co-artemether');

    const byIngredient = searchOfflineCatalog('lumefantrine', 10, storage);
    expect(byIngredient).toHaveLength(1);
    expect(byIngredient[0].activeIngredient).toBe('Artemether; Lumefantrine');

    // Brand-only queries should not match the Drug name field
    expect(searchOfflineCatalog('lonart', 10, storage)).toHaveLength(0);

    // Inactive drugs must not be returned
    expect(searchOfflineCatalog('amox', 10, storage)).toHaveLength(0);
  });

  it('deduplicates concurrent runOfflineSync calls and halts cleanly on mid-batch offline error', async () => {
    const storage = createMemoryStorage();
    enqueueOfflineRequest(
      {
        clientRequestId: 'req-sync-1',
        branchId: 1,
        branchName: 'Awotan',
        drugId: 10,
        genericName: 'Paracetamol',
        activeIngredient: 'Paracetamol',
        requestedBrandText: null,
        reason: 'Out of stock',
        notes: null,
        createdByLabel: null,
        queuedAt: '2026-12-07T12:00:00.000Z',
      },
      storage
    );
    enqueueOfflineRequest(
      {
        clientRequestId: 'req-sync-2',
        branchId: 2,
        branchName: 'Alapata',
        drugId: 20,
        genericName: 'Ibuprofen',
        activeIngredient: 'Ibuprofen',
        requestedBrandText: 'Brustan',
        reason: 'Brand not available',
        alternativeAccepted: true,
        notes: null,
        createdByLabel: null,
        queuedAt: '2026-12-07T12:01:00.000Z',
      },
      storage
    );

    const submittedIds: string[] = [];
    let callCount = 0;

    // Concurrent calls should share one sync loop and drop connection on item 2
    const [resA, resB] = await Promise.all([
      runOfflineSync({
        storage,
        submitItem: async (item) => {
          callCount++;
          if (item.clientRequestId === 'req-sync-2') {
            throw new ApiError('Network connection lost.', 0, true);
          }
          await new Promise((r) => setTimeout(r, 15));
          submittedIds.push(item.clientRequestId);
        },
      }),
      runOfflineSync({
        storage,
        submitItem: async (item) => {
          callCount++;
          submittedIds.push(item.clientRequestId);
        },
      }),
    ]);

    expect(resA).toEqual(resB);
    expect(submittedIds).toEqual(['req-sync-1']);
    expect(callCount).toBe(2);
    expect(resA.syncedCount).toBe(1);
    expect(resA.abortedOffline).toBe(true);
    expect(resA.remainingCount).toBe(1);

    const remaining = getQueuedRequests(storage);
    expect(remaining).toHaveLength(1);
    expect(remaining[0].clientRequestId).toBe('req-sync-2');
    expect(remaining[0].status).toBe('pending');
  });
});

describe('Monthly report chart aggregation', () => {
  it('limits Top 10 drugs bar chart to 10 specs and computes reason, branch, and alternative breakdowns', () => {
    const sampleInputs = Array.from({ length: 12 }, (_, idx) => {
      const drugNum = idx + 1;
      const count = 13 - idx; // Drug 1 has 13 requests, Drug 12 has 2 requests
      return Array.from({ length: count }, (__, reqIdx) => ({
        id: idx * 100 + reqIdx + 1,
        branchName: reqIdx % 2 === 0 ? 'Awotan' : 'Alapata',
        genericName: `Drug-${String(drugNum).padStart(2, '0')}`,
        strength: '500mg',
        dosageForm: 'Tablet',
        activeIngredient: `Drug-${String(drugNum).padStart(2, '0')}`,
        requestedBrandText: reqIdx === 0 ? `Brand-${drugNum}` : null,
        reason:
          reqIdx % 3 === 0
            ? 'Out of stock'
            : reqIdx % 3 === 1
              ? 'Not stocked'
              : 'Brand not available',
        alternativeAccepted: reqIdx % 2 === 0,
        quantityRequested: null,
        createdAt: '2026-12-08T10:00:00.000Z',
      }));
    }).flat();

    const summaryRows = aggregateRequestsForReport(sampleInputs);
    const chartData = buildMonthlyReportChartData(summaryRows, [
      'Awotan',
      'Alapata',
    ]);

    expect(summaryRows).toHaveLength(12);
    expect(chartData.topDrugs).toHaveLength(10);
    expect(chartData.topDrugs[0].rank).toBe(1);
    expect(chartData.topDrugs[0].genericName).toBe('Drug-01');
    expect(chartData.topDrugs[0].requestCount).toBe(13);
    expect(chartData.topDrugs[9].rank).toBe(10);
    expect(chartData.topDrugs[9].genericName).toBe('Drug-10');
    expect(chartData.topDrugs[9].requestCount).toBe(4);
    expect(chartData.maxTopDrugCount).toBe(13);

    const sumReasons = chartData.reasonBreakdown.reduce((s, r) => s + r.count, 0);
    expect(sumReasons).toBe(chartData.totalRequests);
    const sumBranches = chartData.branchBreakdown.reduce((s, b) => s + b.count, 0);
    expect(sumBranches).toBe(chartData.totalRequests);
    expect(chartData.alternativeBreakdown.totalAnswered).toBe(
      chartData.totalRequests
    );
    expect(
      chartData.alternativeBreakdown.yesCount +
        chartData.alternativeBreakdown.noCount
    ).toBe(chartData.totalRequests);
  });

  it('aggregates Top 10 requested brands excluding unbranded requests and computes branch/reason/drug splits', () => {
    const sampleInputs: RequestInputForAggregation[] = Array.from({ length: 12 }, (_, idx) => {
      const brandNum = idx + 1;
      const count = 13 - idx;
      return Array.from({ length: count }, (__, reqIdx) => ({
        id: 2000 + idx * 100 + reqIdx + 1,
        branchName: reqIdx % 2 === 0 ? 'Awotan' : 'Alapata',
        genericName: reqIdx % 2 === 0 ? 'Amlodipine' : 'Paracetamol',
        strength: reqIdx % 2 === 0 ? '10mg' : '500mg',
        dosageForm: 'Tablet',
        activeIngredient: reqIdx % 2 === 0 ? 'Amlodipine' : 'Paracetamol',
        requestedBrandText:
          reqIdx === 0 ? `brand-${String(brandNum).padStart(2, '0')}` : `Brand-${String(brandNum).padStart(2, '0')}`,
        reason: reqIdx % 2 === 0 ? 'Brand not available' : 'Out of stock',
        alternativeAccepted: reqIdx % 3 === 0,
        quantityRequested: null,
        createdAt: '2026-12-08T11:00:00.000Z',
      }));
    }).flat();

    // Add unbranded requests that must NOT appear in Top 10 brands
    sampleInputs.push(
      {
        id: 9991,
        branchName: 'Awotan',
        genericName: 'Metformin',
        strength: '500mg',
        dosageForm: 'Tablet',
        activeIngredient: 'Metformin',
        requestedBrandText: null,
        reason: 'Out of stock',
        alternativeAccepted: true,
        quantityRequested: null,
        createdAt: '2026-12-08T12:00:00.000Z',
      },
      {
        id: 9992,
        branchName: 'Alapata',
        genericName: 'Metformin',
        strength: '500mg',
        dosageForm: 'Tablet',
        activeIngredient: 'Metformin',
        requestedBrandText: '   ',
        reason: 'Not stocked',
        alternativeAccepted: false,
        quantityRequested: null,
        createdAt: '2026-12-08T12:05:00.000Z',
      }
    );

    const summaryRows = aggregateRequestsForReport(sampleInputs);
    const brandRows = aggregateBrandsForReport(sampleInputs);
    const chartData = buildMonthlyReportChartData(
      summaryRows,
      ['Awotan', 'Alapata'],
      brandRows
    );

    expect(brandRows).toHaveLength(12);
    expect(chartData.topBrands).toHaveLength(10);
    expect(chartData.totalBrandCount).toBe(12);
    expect(chartData.topBrands[0].rank).toBe(1);
    expect(chartData.topBrands[0].brandName).toBe('Brand-01');
    expect(chartData.topBrands[0].requestCount).toBe(13);
    expect(chartData.topBrands[0].byBranch).toEqual([
      { label: 'Awotan', count: 7 },
      { label: 'Alapata', count: 6 },
    ]);
    expect(chartData.topBrands[0].topDrugs.length).toBe(2);
    expect(chartData.topBrands[9].rank).toBe(10);
    expect(chartData.topBrands[9].brandName).toBe('Brand-10');
    expect(chartData.topBrands[9].requestCount).toBe(4);
    expect(chartData.maxTopBrandCount).toBe(13);
  });
});

describe('Bulk drug upload parsing and NAFDAC Greenbook matching', () => {
  it('parses newline lists, single-column CSVs with headers, comma lists, and structured CSVs', () => {
    const newlineList = parseBulkDrugNamesInput(
      'Augmentin 625mg\nLonart DS\naugmentin 625mg\nWellman Original'
    );
    expect(newlineList).toEqual({
      mode: 'name_list',
      names: ['Augmentin 625mg', 'Lonart DS', 'Wellman Original'],
    });

    const singleColCsv = parseBulkDrugNamesInput(
      'Brand Name,Branch\nPanadol Extra,Awotan\nZinnat 500mg,Alapata'
    );
    expect(singleColCsv).toEqual({
      mode: 'name_list',
      names: ['Panadol Extra', 'Zinnat 500mg'],
    });

    const commaLine = parseBulkDrugNamesInput('Lonart DS, Panadol Extra, Wellman');
    expect(commaLine).toEqual({
      mode: 'name_list',
      names: ['Lonart DS', 'Panadol Extra', 'Wellman'],
    });

    const structured = parseBulkDrugNamesInput(
      'generic_name,active_ingredient,brands\nParacetamol,Paracetamol,Panadol;Emzor Paracetamol'
    );
    expect(structured.mode).toBe('structured_csv');
    if (structured.mode === 'structured_csv') {
      expect(structured.rows[0].genericName).toBe('Paracetamol');
    }
  });

  it('extracts clean generic names and scores NAFDAC Greenbook brand matches accurately', async () => {
    const actual = await vi.importActual<typeof import('../lib/brand-lookup.ts')>(
      '../lib/brand-lookup.ts'
    );

    expect(
      actual.extractCleanGenericFromNafdacIngredient(
        'Amoxicillin (Amoxicillin Trihydrate); Clavulanic Acid (Potassium Clavulanate)'
      )
    ).toBe('Amoxicillin; Clavulanic Acid');
    expect(
      actual.extractCleanGenericFromNafdacIngredient(
        'Ciprofloxacin (Ciprofloxacin Hydrochloride)'
      )
    ).toBe('Ciprofloxacin');

    expect(actual.buildNafdacQueryVariants('Augmentin 625mg Tablets')).toEqual([
      'Augmentin 625mg Tablets',
      'Augmentin',
    ]);
    expect(actual.buildNafdacQueryVariants('Lonart DS')).toEqual([
      'Lonart DS',
      'Lonart',
    ]);

    const panadolPlainScore = actual.scoreNafdacGreenbookBrandCandidate(
      {
        brandName: 'Panadol Tablets',
        genericName: 'Paracetamol',
        activeIngredient: 'Paracetamol',
        strength: '500 mg',
        dosageForm: 'Tablet',
      },
      'Panadol'
    );
    const panadolExtraScore = actual.scoreNafdacGreenbookBrandCandidate(
      {
        brandName: 'Panadol Extra Caplet',
        genericName: 'Paracetamol; Caffeine',
        activeIngredient: 'Paracetamol; Caffeine',
        strength: '500 mg; 30 mg',
        dosageForm: 'Caplet',
      },
      'Panadol'
    );
    expect(panadolPlainScore).toBeGreaterThan(panadolExtraScore);

    // Substring inside unrelated word ("Amoxil" vs "Vamoxil") must be rejected
    expect(
      actual.scoreNafdacGreenbookBrandCandidate(
        {
          brandName: 'Vamoxil Suspension',
          genericName: 'Amoxicillin',
          activeIngredient: 'Amoxicillin',
        },
        'Amoxil 500mg'
      )
    ).toBeLessThan(0);

    // Unrelated brand must be rejected so caller falls back to uploaded name
    expect(
      actual.scoreNafdacGreenbookBrandCandidate(
        {
          brandName: 'Menovit Capsules',
          genericName: 'Multivitamins',
          activeIngredient: 'Multivitamins',
        },
        'Wellman Original'
      )
    ).toBeLessThan(0);
  });

  it('uses uploaded drug name as both generic and brand name when not found in NAFDAC Greenbook', async () => {
    const reports = await vi.importActual<typeof import('../lib/reports.ts')>(
      '../lib/reports.ts'
    );

    const unmatched = reports.buildUnmatchedNafdacBulkItem('  Wellman   Original  ');
    expect(unmatched).toEqual({
      uploadedName: 'Wellman Original',
      matched: false,
      genericName: 'Wellman Original',
      activeIngredient: 'Wellman Original',
      matchedBrandName: 'Wellman Original',
      strength: null,
      dosageForm: null,
      nafdacRegNo: null,
      source: 'unmatched_fallback',
    });

    // Unmatched item keeps uploaded name as brand even when genericName matches uploadedName
    expect(reports.resolveBrandAliasForMatchedItem(unmatched)).toBe('Wellman Original');

    // Unmatched item also keeps uploaded name as brand if admin edits genericName in preview
    expect(
      reports.resolveBrandAliasForMatchedItem({
        ...unmatched,
        genericName: 'Multivitamin + Minerals',
      })
    ).toBe('Wellman Original');

    // Matched item adds uploaded brand when it differs from matched generic, and skips identical generic
    expect(
      reports.resolveBrandAliasForMatchedItem({
        matched: true,
        uploadedName: 'Lonart DS',
        genericName: 'Artemether; Lumefantrine',
        matchedBrandName: 'Lonart Dispersible Tablets',
      })
    ).toBe('Lonart DS');
    expect(
      reports.resolveBrandAliasForMatchedItem({
        matched: true,
        uploadedName: 'Paracetamol',
        genericName: 'Paracetamol',
        matchedBrandName: 'Panadol Tablets',
      })
    ).toBeNull();
  });

  it('normalizes ingredient keys across NAFDAC, catalog, and online sources to prevent duplicate drugs', async () => {
    const reports = await vi.importActual<typeof import('../lib/reports.ts')>(
      '../lib/reports.ts'
    );

    const nafdacKey = reports.normalizeIngredientKey(
      'Amoxicillin (Amoxicillin Trihydrate); Clavulanic Acid (Potassium Clavulanate)'
    );
    const slashKey = reports.normalizeIngredientKey('Amoxicillin / Clavulanic Acid');
    const plusKey = reports.normalizeIngredientKey('Clavulanic Acid + Amoxicillin');
    const andKey = reports.normalizeIngredientKey('Amoxicillin and Clavulanic Acid');

    expect(nafdacKey).toBe('amoxicillin;clavulanic acid');
    expect(slashKey).toBe(nafdacKey);
    expect(plusKey).toBe(nafdacKey);
    expect(andKey).toBe(nafdacKey);
    expect(reports.normalizeIngredientKey('Amlodipine Besylate')).toBe('amlodipine');
  });
});





