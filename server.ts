import 'dotenv/config';
import crypto from 'node:crypto';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import { z } from 'zod';
import {
  createCatalogDrug,
  createDrugRequest,
  createOrMergeInlineDrug,
  deleteDrugRequest,
  getCatalogGenericNames,
  getDrugRequestById,
  getMonthlyReportSummary,
  getOfflineCatalogSnapshot,
  getRawReportRows,
  importCatalogSeedRows,
  importMatchedNafdacCatalogItems,
  listAllUsers,
  listBranches,
  listCatalogDrugs,
  listRecentRequests,
  matchDrugNamesAgainstNafdacGreenbook,
  resolveBrandToDrug,
  searchActiveDrugs,
  searchLocalBrands,
  updateCatalogDrug,
  updateDrugRequest,
  updateUserRole,
} from './src/db/repositories.ts';
import { REQUEST_REASONS } from './src/db/schema.ts';
import {
  searchNafdacGreenbookBrands,
  searchOnlineBrands,
} from './src/lib/brand-lookup.ts';
import {
  getLagosDayBounds,
  getLagosMonthBounds,
} from './src/lib/time.ts';
import {
  formatRawRequestsCsv,
  formatSummaryReportCsv,
  parseCatalogSeedCsv,
} from './src/lib/reports.ts';
import {
  type AuthRequest,
  requireAdmin,
  requireAuth,
} from './src/middleware/auth.ts';

function parsePositiveInt(raw: unknown): number | null {
  const num = Number(raw);
  if (!Number.isInteger(num) || num <= 0) return null;
  return num;
}

function parseReportFilters(query: Request['query']): {
  fromDate: Date;
  toDate: Date;
  branchId?: number;
  reason?: string;
  month: string;
  fromStr: string;
  toStr: string;
} {
  const rawMonth = typeof query.month === 'string' ? query.month.trim() : '';
  const monthBounds = getLagosMonthBounds(rawMonth || undefined);

  const rawFrom = typeof query.from === 'string' ? query.from.trim() : '';
  const rawTo = typeof query.to === 'string' ? query.to.trim() : '';

  let fromDate = monthBounds.fromDate;
  let toDate = monthBounds.toDate;
  let fromStr = monthBounds.fromStr;
  let toStr = monthBounds.toStr;

  if (!rawMonth && (/^\d{4}-\d{2}-\d{2}$/.test(rawFrom) || /^\d{4}-\d{2}-\d{2}$/.test(rawTo))) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(rawFrom)) {
      const parsed = new Date(`${rawFrom}T00:00:00.000+01:00`);
      if (!Number.isNaN(parsed.getTime())) {
        fromDate = parsed;
        fromStr = rawFrom;
      }
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(rawTo)) {
      const parsed = new Date(`${rawTo}T23:59:59.999+01:00`);
      if (!Number.isNaN(parsed.getTime())) {
        toDate = parsed;
        toStr = rawTo;
      }
    }
    if (fromDate > toDate) {
      const tempDate = fromDate;
      fromDate = toDate;
      toDate = tempDate;
      const tempStr = fromStr;
      fromStr = toStr;
      toStr = tempStr;
    }
  }

  const branchParam = typeof query.branchId === 'string' ? query.branchId.trim() : 'all';
  const branchId = branchParam === 'all' || branchParam === '' ? undefined : parsePositiveInt(branchParam) ?? undefined;

  const reasonParam = typeof query.reason === 'string' ? query.reason.trim() : 'all';
  const reason = reasonParam === 'all' || reasonParam === '' ? undefined : reasonParam;

  return {
    fromDate,
    toDate,
    branchId,
    reason,
    month: monthBounds.month,
    fromStr,
    toStr,
  };
}

function safeComparePasscode(input: string, expected: string): boolean {
  const a = Buffer.from(input, 'utf-8');
  const b = Buffer.from(expected, 'utf-8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

const inlineDrugSchema = z.object({
  genericName: z.string().trim().min(2, 'Drug name must be at least 2 characters').max(500),
  activeIngredient: z.string().trim().max(1000).optional(),
  strength: z.string().trim().max(500).optional(),
  dosageForm: z.string().trim().max(240).optional(),
  brand: z.string().trim().max(300).optional(),
});

const resolveBrandSchema = z.object({
  brandName: z.string().trim().min(1, 'Brand name is required').max(300),
  activeIngredient: z.string().trim().min(2, 'Active ingredient is required').max(1000),
  genericName: z.string().trim().min(2).max(500).optional(),
  strength: z.string().trim().max(500).optional(),
  dosageForm: z.string().trim().max(240).optional(),
  drugId: z.number().int().positive().optional(),
});

const createRequestSchema = z
  .object({
    branchId: z.number().int().positive(),
    drugId: z.number().int(),
    inlineDrug: inlineDrugSchema.optional().nullable(),
    strength: z.string().trim().max(500).optional().nullable(),
    dosageForm: z.string().trim().max(240).optional().nullable(),
    requestedBrandText: z.string().trim().max(300).optional().nullable(),
    reason: z.enum(REQUEST_REASONS),
    alternativeAccepted: z.boolean().optional().nullable(),
    quantityRequested: z.number().int().positive().max(100_000).optional().nullable(),
    notes: z.string().trim().max(500).optional().nullable(),
    createdByLabel: z.string().trim().max(120).optional().nullable(),
    clientRequestId: z.string().trim().min(8).max(100).optional().nullable(),
    clientCreatedAt: z.string().trim().optional().nullable(),
  })
  .refine((val) => val.drugId > 0 || Boolean(val.inlineDrug), {
    message: 'Select a drug from the catalog or provide drug details.',
  })
  .refine(
    (val) =>
      val.reason !== 'Brand not available' ||
      Boolean(val.requestedBrandText?.trim()),
    {
      message: 'Enter the brand requested when choosing "Brand not available".',
    }
  )
  .refine(
    (val) => typeof val.alternativeAccepted === 'boolean',
    {
      message: 'Select whether an alternative was accepted (Yes or No).',
    }
  );

const updateRequestSchema = z.object({
  drugId: z.number().int().positive().optional(),
  strength: z.string().trim().max(500).optional().nullable(),
  dosageForm: z.string().trim().max(240).optional().nullable(),
  requestedBrandText: z.string().trim().max(300).optional().nullable(),
  reason: z.enum(REQUEST_REASONS).optional(),
  alternativeAccepted: z.boolean().optional().nullable(),
  quantityRequested: z.number().int().positive().max(100_000).optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
  editedByLabel: z.string().trim().max(120).optional().nullable(),
});

const catalogCreateSchema = z.object({
  genericName: z.string().trim().min(2).max(1000),
  activeIngredient: z.string().trim().max(2000).optional(),
  strength: z.string().trim().max(1000).optional().nullable(),
  dosageForm: z.string().trim().max(500).optional().nullable(),
  brands: z.array(z.string().trim().min(1).max(300)).max(200).default([]),
  active: z.boolean().optional(),
  needsReview: z.boolean().optional(),
});

const catalogUpdateSchema = z.object({
  genericName: z.string().trim().min(2).max(1000).optional(),
  activeIngredient: z.string().trim().max(2000).optional(),
  strength: z.string().trim().max(1000).optional().nullable(),
  dosageForm: z.string().trim().max(500).optional().nullable(),
  brands: z.array(z.string().trim().min(1).max(300)).max(200).optional(),
  active: z.boolean().optional(),
  needsReview: z.boolean().optional(),
});

const catalogImportSchema = z.object({
  csvText: z.string().min(1).max(1_000_000),
});

const catalogMatchNafdacSchema = z.object({
  names: z.array(z.string().trim().min(1).max(500)).min(1).max(250),
});

const catalogImportMatchedSchema = z.object({
  items: z
    .array(
      z.object({
        uploadedName: z.string().trim().min(1).max(500),
        matched: z.boolean(),
        genericName: z.string().trim().min(1).max(1000),
        activeIngredient: z.string().trim().min(1).max(2000),
        matchedBrandName: z.string().trim().max(500).nullable(),
        strength: z.string().trim().max(1000).nullable(),
        dosageForm: z.string().trim().max(500).nullable(),
        nafdacRegNo: z.string().trim().max(500).nullable(),
        source: z.enum(['nafdac_greenbook', 'unmatched_fallback']),
      })
    )
    .min(1)
    .max(250),
});

export function createApp() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.get('/api/me', requireAuth, (req: AuthRequest, res: Response) => {
    res.json({
      user: req.dbUser,
      branchPasscodeRequired: Boolean(process.env.BRANCH_PASSCODE?.trim()),
    });
  });

  app.post('/api/branch/verify', requireAuth, (req: AuthRequest, res: Response) => {
    const expected = process.env.BRANCH_PASSCODE?.trim() ?? '';
    if (!expected) {
      return res.json({ verified: true });
    }
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (!passcode || !safeComparePasscode(passcode, expected)) {
      return res.status(401).json({ error: 'Invalid branch passcode.' });
    }
    return res.json({ verified: true });
  });

  app.get('/api/branches', requireAuth, async (_req: AuthRequest, res: Response) => {
    try {
      const data = await listBranches();
      res.json({ branches: data });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to load branches.';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/drugs/search', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q : '';
      const limit = parsePositiveInt(req.query.limit) ?? 15;
      if (q.trim().length < 2) {
        return res.json({ drugs: [] });
      }
      const data = await searchActiveDrugs(q, limit);
      res.json({ drugs: data });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to search catalog.';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/drugs/catalog-snapshot', requireAuth, async (_req: AuthRequest, res: Response) => {
    try {
      const data = await getOfflineCatalogSnapshot();
      res.json({ drugs: data });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to load catalog snapshot.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/drugs/inline', requireAuth, async (req: AuthRequest, res: Response) => {
    const parsed = inlineDrugSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid drug details.',
      });
    }
    try {
      const result = await createOrMergeInlineDrug(parsed.data);
      res.status(result.created ? 201 : 200).json(result);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to add drug.';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/brands/search', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
      const limit = parsePositiveInt(req.query.limit) ?? 12;
      if (q.length < 2) {
        return res.json({ suggestions: [] });
      }

      // Tier 1: Search internal catalog first
      const localMatches = await searchLocalBrands(q, Math.min(limit, 12));
      if (localMatches.length > 0) {
        return res.json({ suggestions: localMatches.slice(0, limit) });
      }

      // Tier 2: Search NAFDAC Greenbook only if not found in internal catalog
      const nafdacMatches = await searchNafdacGreenbookBrands(q, limit);
      if (nafdacMatches.length > 0) {
        return res.json({ suggestions: nafdacMatches.slice(0, limit) });
      }

      // Tier 3: Search online pharmacy/drug sources only if still not found
      const knownGenerics = await getCatalogGenericNames();
      const onlineMatches = await searchOnlineBrands(q, limit, knownGenerics, {
        skipNafdac: true,
      });

      res.json({ suggestions: onlineMatches.slice(0, limit) });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to search brands.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/brands/resolve', requireAuth, async (req: AuthRequest, res: Response) => {
    const parsed = resolveBrandSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid brand selection.',
      });
    }
    try {
      const result = await resolveBrandToDrug(parsed.data);
      res.json(result);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to resolve brand.';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/requests', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const branchParam = typeof req.query.branchId === 'string' ? req.query.branchId : '';
      const branchId =
        branchParam === 'all' || branchParam === ''
          ? undefined
          : parsePositiveInt(branchParam) ?? undefined;
      const reason = typeof req.query.reason === 'string' ? req.query.reason : undefined;
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      const dateParam = typeof req.query.date === 'string' ? req.query.date.trim() : '';
      const limit = parsePositiveInt(req.query.limit) ?? 50;

      let fromDate: Date | undefined;
      let toDate: Date | undefined;
      if (/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
        const bounds = getLagosDayBounds(dateParam);
        fromDate = bounds.fromDate;
        toDate = bounds.toDate;
      }

      const rows = await listRecentRequests({
        branchId,
        reason,
        search,
        fromDate,
        toDate,
        limit,
      });
      const isAdmin = req.dbUser?.role === 'admin';
      const uid = req.user?.uid ?? '';

      const enriched = rows.map((row) => ({
        ...row,
        canEdit: isAdmin || row.createdByUid === uid,
        canDelete: isAdmin || row.createdByUid === uid,
      }));
      res.json({ requests: enriched });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to load requests.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/requests', requireAuth, async (req: AuthRequest, res: Response) => {
    const parsed = createRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid request payload.',
      });
    }

    let clientCreatedAt: Date | null = null;
    if (parsed.data.clientCreatedAt) {
      const candidate = new Date(parsed.data.clientCreatedAt);
      const now = Date.now();
      const ninetyDaysMs = 90 * 24 * 60 * 60 * 1000;
      const fiveMinutesMs = 5 * 60 * 1000;
      if (
        !Number.isNaN(candidate.getTime()) &&
        candidate.getTime() <= now + fiveMinutesMs &&
        candidate.getTime() >= now - ninetyDaysMs
      ) {
        clientCreatedAt = candidate;
      }
    }

    try {
      const created = await createDrugRequest({
        branchId: parsed.data.branchId,
        drugId: parsed.data.drugId,
        inlineDrug: parsed.data.inlineDrug ?? null,
        strength: parsed.data.strength ?? null,
        dosageForm: parsed.data.dosageForm ?? null,
        requestedBrandText: parsed.data.requestedBrandText,
        reason: parsed.data.reason,
        alternativeAccepted: parsed.data.alternativeAccepted ?? null,
        quantityRequested: parsed.data.quantityRequested ?? null,
        notes: parsed.data.notes,
        createdByLabel: parsed.data.createdByLabel,
        clientRequestId: parsed.data.clientRequestId,
        clientCreatedAt,
        createdByUid: req.user!.uid,
      });
      const { deduplicated, ...requestRow } = created;
      res.status(deduplicated ? 200 : 201).json({
        request: {
          ...requestRow,
          canEdit: true,
          canDelete: true,
        },
        deduplicated: Boolean(deduplicated),
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to save request.';
      const status =
        message.includes('Invalid branch') || message.includes('not found') ? 400 : 500;
      res.status(status).json({ error: message });
    }
  });

  app.patch('/api/requests/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      return res.status(400).json({ error: 'Invalid request ID.' });
    }

    const parsed = updateRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid update payload.',
      });
    }

    try {
      const existing = await getDrugRequestById(id);
      if (!existing) {
        return res.status(404).json({ error: 'Request not found.' });
      }

      const isAdmin = req.dbUser?.role === 'admin';
      if (!isAdmin && existing.createdByUid !== req.user?.uid) {
        return res.status(403).json({
          error: 'You can only edit requests created from your account.',
        });
      }

      const fallbackEditorLabel =
        req.dbUser?.displayName || req.dbUser?.email || 'Branch Staff';
      const editedByLabel =
        parsed.data.editedByLabel?.trim() || fallbackEditorLabel;

      const updated = await updateDrugRequest(id, {
        ...parsed.data,
        editedByLabel,
      });
      res.json({ request: updated });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to update request.';
      res.status(500).json({ error: message });
    }
  });

  app.delete('/api/requests/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      return res.status(400).json({ error: 'Invalid request ID.' });
    }
    try {
      const existing = await getDrugRequestById(id);
      if (!existing) {
        return res.status(404).json({ error: 'Request not found.' });
      }

      const isAdmin = req.dbUser?.role === 'admin';
      if (!isAdmin && existing.createdByUid !== req.user?.uid) {
        return res.status(403).json({
          error: 'You can only delete requests created from your account.',
        });
      }

      await deleteDrugRequest(id);
      res.json({ deletedId: id });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to delete request.';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/reports/monthly', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const filters = parseReportFilters(req.query);
      const report = await getMonthlyReportSummary(filters);
      res.json({
        ...report,
        filters: {
          month: filters.month,
          from: filters.fromStr,
          to: filters.toStr,
          branchId: filters.branchId ?? 'all',
          reason: filters.reason ?? 'all',
        },
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to load monthly report.';
      res.status(500).json({ error: message });
    }
  });

  app.get(
    '/api/reports/export/summary.csv',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const filters = parseReportFilters(req.query);
        const report = await getMonthlyReportSummary(filters);
        const csv = formatSummaryReportCsv(report.rows);
        const filename = `minarets-summary-${filters.month}.csv`;
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.send(csv);
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : 'Failed to export summary CSV.';
        res.status(500).json({ error: message });
      }
    }
  );

  app.get(
    '/api/reports/export/raw.csv',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const filters = parseReportFilters(req.query);
        const rows = await getRawReportRows(filters);
        const csv = formatRawRequestsCsv(rows);
        const filename = `minarets-raw-requests-${filters.month}.csv`;
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.send(csv);
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : 'Failed to export raw CSV.';
        res.status(500).json({ error: message });
      }
    }
  );

  app.get(
    '/api/catalog',
    requireAuth,
    requireAdmin,
    async (req: AuthRequest, res: Response) => {
      try {
        const q = typeof req.query.q === 'string' ? req.query.q : '';
        const statusParam = typeof req.query.status === 'string' ? req.query.status : 'all';
        const status =
          statusParam === 'active' ||
          statusParam === 'inactive' ||
          statusParam === 'needs_review'
            ? statusParam
            : 'all';
        const page = parsePositiveInt(req.query.page) ?? 1;
        const pageSize = parsePositiveInt(req.query.pageSize) ?? 25;

        const data = await listCatalogDrugs({ q, status, page, pageSize });
        res.json(data);
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : 'Failed to load catalog.';
        res.status(500).json({ error: message });
      }
    }
  );

  app.post(
    '/api/catalog',
    requireAuth,
    requireAdmin,
    async (req: AuthRequest, res: Response) => {
      const parsed = catalogCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message ?? 'Invalid drug catalog entry.',
        });
      }
      try {
        const drug = await createCatalogDrug(parsed.data);
        res.status(201).json({ drug });
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : 'Failed to create catalog drug.';
        res.status(500).json({ error: message });
      }
    }
  );

  app.patch(
    '/api/catalog/:id',
    requireAuth,
    requireAdmin,
    async (req: AuthRequest, res: Response) => {
      const id = parsePositiveInt(req.params.id);
      if (!id) {
        return res.status(400).json({ error: 'Invalid catalog drug ID.' });
      }
      const parsed = catalogUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message ?? 'Invalid catalog update payload.',
        });
      }
      try {
        const drug = await updateCatalogDrug(id, parsed.data);
        if (!drug) {
          return res.status(404).json({ error: 'Catalog drug not found.' });
        }
        res.json({ drug });
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : 'Failed to update catalog drug.';
        res.status(500).json({ error: message });
      }
    }
  );

  app.post(
    '/api/catalog/import',
    requireAuth,
    requireAdmin,
    async (req: AuthRequest, res: Response) => {
      const parsed = catalogImportSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'CSV content is required.' });
      }
      try {
        const rows = parseCatalogSeedCsv(parsed.data.csvText);
        if (rows.length === 0) {
          return res.status(400).json({
            error: 'No valid drug rows found. Expected columns: generic_name, active_ingredient, brands.',
          });
        }
        const summary = await importCatalogSeedRows(rows);
        res.json({ summary });
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : 'Failed to import CSV.';
        res.status(500).json({ error: message });
      }
    }
  );

  app.post(
    '/api/catalog/match-nafdac',
    requireAuth,
    requireAdmin,
    async (req: AuthRequest, res: Response) => {
      const parsed = catalogMatchNafdacSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error:
            parsed.error.issues[0]?.message ??
            'Provide between 1 and 250 drug names to match.',
        });
      }
      try {
        const items = await matchDrugNamesAgainstNafdacGreenbook(parsed.data.names);
        res.json({ items });
      } catch (error: unknown) {
        const message =
          error instanceof Error
            ? error.message
            : 'Failed to match drug names in NAFDAC Greenbook.';
        res.status(500).json({ error: message });
      }
    }
  );

  app.post(
    '/api/catalog/import-matched',
    requireAuth,
    requireAdmin,
    async (req: AuthRequest, res: Response) => {
      const parsed = catalogImportMatchedSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error:
            parsed.error.issues[0]?.message ??
            'Invalid matched catalog items payload.',
        });
      }
      try {
        const summary = await importMatchedNafdacCatalogItems(parsed.data.items);
        res.json({ summary });
      } catch (error: unknown) {
        const message =
          error instanceof Error
            ? error.message
            : 'Failed to save matched catalog drugs.';
        res.status(500).json({ error: message });
      }
    }
  );

  app.get(
    '/api/admin/users',
    requireAuth,
    requireAdmin,
    async (_req: AuthRequest, res: Response) => {
      try {
        const data = await listAllUsers();
        res.json({ users: data });
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : 'Failed to list staff users.';
        res.status(500).json({ error: message });
      }
    }
  );

  app.patch(
    '/api/admin/users/:id/role',
    requireAuth,
    requireAdmin,
    async (req: AuthRequest, res: Response) => {
      const id = parsePositiveInt(req.params.id);
      if (!id) {
        return res.status(400).json({ error: 'Invalid user ID.' });
      }
      const role = req.body?.role;
      if (role !== 'admin' && role !== 'pharmacist') {
        return res.status(400).json({ error: 'Role must be admin or pharmacist.' });
      }
      if (req.dbUser?.id === id && role !== 'admin') {
        return res.status(400).json({ error: 'You cannot remove your own admin access.' });
      }
      try {
        const updated = await updateUserRole(id, role);
        if (!updated) {
          return res.status(404).json({ error: 'User not found.' });
        }
        res.json({ user: updated });
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : 'Failed to update role.';
        res.status(500).json({ error: message });
      }
    }
  );

  return app;
}

async function startServer() {
  const app = createApp();
  const port = Number(process.env.PORT) || 3000;

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Minarets Drug Request Logger listening on port ${port}`);
  });
}

if (process.env.NODE_ENV !== 'test' && !process.env.VITEST) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
