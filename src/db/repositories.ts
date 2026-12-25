import { readFileSync } from 'node:fs';
import { and, desc, eq, gte, ilike, lte, or, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  branches,
  drugRequests,
  drugs,
  users,
  type RequestReason,
} from './schema.ts';
import {
  aggregateBrandsForReport,
  aggregateRequestsForReport,
  buildUnmatchedNafdacBulkItem,
  normalizeIngredientKey,
  normalizeReasonLabel,
  resolveBrandAliasForMatchedItem,
  type BrandReportRow,
  type ParsedSeedCsvRow,
  type RawReportRow,
  type SummaryReportRow,
} from '../lib/reports.ts';
import { inferStrengthAndFormFromBrands } from '../lib/time.ts';
import {
  cleanResidualProductTitle,
  extractCleanGenericFromNafdacIngredient,
  scoreNafdacGreenbookBrandCandidate,
  searchNafdacGreenbookForBrand,
} from '../lib/brand-lookup.ts';
import type { NafdacBulkMatchItem } from '../types.ts';

interface SeedDrugEntry {
  genericName: string;
  activeIngredient: string;
  brands: string[];
  source?: string;
}

let seedInitPromise: Promise<void> | null = null;

function isConfiguredAdminEmail(email: string): boolean {
  const configured = (process.env.ADMIN_EMAIL ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return configured.includes(email.toLowerCase());
}

export async function getOrCreateUser(
  uid: string,
  email: string,
  displayName?: string | null
) {
  try {
    const existing = await db
      .select()
      .from(users)
      .where(eq(users.uid, uid))
      .limit(1);

    if (existing[0]) {
      const shouldBeAdmin =
        isConfiguredAdminEmail(email) || existing[0].role === 'admin';
      const nextRole = shouldBeAdmin ? 'admin' : existing[0].role;
      const updated = await db
        .update(users)
        .set({
          email,
          displayName: displayName ?? existing[0].displayName,
          role: nextRole,
        })
        .where(eq(users.uid, uid))
        .returning();
      return updated[0];
    }

    const totalUsersResult = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(users);
    const totalUsers = totalUsersResult[0]?.count ?? 0;

    const initialRole =
      isConfiguredAdminEmail(email) ||
      (!process.env.ADMIN_EMAIL && totalUsers === 0)
        ? 'admin'
        : 'pharmacist';

    const inserted = await db
      .insert(users)
      .values({
        uid,
        email,
        displayName: displayName ?? null,
        role: initialRole,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
          displayName: displayName ?? null,
        },
      })
      .returning();

    return inserted[0];
  } catch (error) {
    console.error('Database query failed in getOrCreateUser:', error);
    throw new Error('Failed to verify user account.', { cause: error });
  }
}

export async function ensureBranchesAndCatalogSeeded(): Promise<void> {
  if (seedInitPromise) {
    return seedInitPromise;
  }

  seedInitPromise = (async () => {
    try {
      await db
        .insert(branches)
        .values([
          { slug: 'awotan', name: 'Awotan' },
          { slug: 'alapata', name: 'Alapata' },
        ])
        .onConflictDoNothing({ target: branches.slug });

      const countRows = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(drugs);
      const count = countRows[0]?.count ?? 0;

      if (count === 0) {
        const seedUrl = new URL('./nafdac-seed.json', import.meta.url);
        const raw = readFileSync(seedUrl, 'utf-8');
        const entries = JSON.parse(raw) as SeedDrugEntry[];
        const batchSize = 250;
        for (let i = 0; i < entries.length; i += batchSize) {
          const batch = entries.slice(i, i + batchSize).map((item) => ({
            genericName: item.genericName.trim(),
            activeIngredient: (item.activeIngredient || item.genericName).trim(),
            brands: Array.isArray(item.brands) ? item.brands : [],
            source: item.source || 'nafdac_greenbook',
            active: true,
          }));
          if (batch.length > 0) {
            await db.insert(drugs).values(batch);
          }
        }
      }
    } catch (error) {
      seedInitPromise = null;
      console.error('Failed to ensure branches and catalog seed:', error);
      throw new Error('Database initialization failed.', { cause: error });
    }
  })();

  return seedInitPromise;
}

export async function listBranches() {
  try {
    await ensureBranchesAndCatalogSeeded();
    return await db.select().from(branches).orderBy(branches.id);
  } catch (error) {
    console.error('Database query failed in listBranches:', error);
    throw new Error('Failed to load branches.', { cause: error });
  }
}

export async function searchActiveDrugs(query: string, limit = 15) {
  try {
    await ensureBranchesAndCatalogSeeded();
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      return [];
    }

    const pattern = `%${trimmed}%`;
    const prefixPattern = `${trimmed}%`;

    const rows = await db
      .select({
        id: drugs.id,
        genericName: drugs.genericName,
        activeIngredient: drugs.activeIngredient,
        strength: drugs.strength,
        dosageForm: drugs.dosageForm,
        brands: drugs.brands,
        source: drugs.source,
        needsReview: drugs.needsReview,
        active: drugs.active,
      })
      .from(drugs)
      .where(
        and(
          eq(drugs.active, true),
          or(
            ilike(drugs.genericName, pattern),
            ilike(drugs.activeIngredient, pattern)
          )
        )
      )
      .orderBy(
        sql`CASE
          WHEN lower(${drugs.genericName}) = lower(${trimmed}) THEN 0
          WHEN lower(${drugs.activeIngredient}) = lower(${trimmed}) THEN 1
          WHEN ${drugs.genericName} ILIKE ${prefixPattern} THEN 2
          WHEN ${drugs.activeIngredient} ILIKE ${prefixPattern} THEN 3
          ELSE 4
        END`,
        drugs.genericName
      )
      .limit(Math.min(Math.max(limit, 1), 30));

    return rows.map((row) => {
      const inferred = inferStrengthAndFormFromBrands(row.brands ?? []);
      return {
        ...row,
        strength: row.strength || inferred.strength,
        dosageForm: row.dosageForm || inferred.dosageForm,
      };
    });
  } catch (error) {
    console.error('Database query failed in searchActiveDrugs:', error);
    throw new Error('Failed to search drug catalog.', { cause: error });
  }
}

export async function getOfflineCatalogSnapshot() {
  try {
    await ensureBranchesAndCatalogSeeded();
    const rows = await db
      .select({
        id: drugs.id,
        genericName: drugs.genericName,
        activeIngredient: drugs.activeIngredient,
        strength: drugs.strength,
        dosageForm: drugs.dosageForm,
        brands: drugs.brands,
        source: drugs.source,
        needsReview: drugs.needsReview,
        active: drugs.active,
      })
      .from(drugs)
      .where(eq(drugs.active, true))
      .orderBy(drugs.genericName);

    return rows.map((row) => {
      const inferred = inferStrengthAndFormFromBrands(row.brands ?? []);
      return {
        ...row,
        strength: row.strength || inferred.strength,
        dosageForm: row.dosageForm || inferred.dosageForm,
      };
    });
  } catch (error) {
    console.error('Database query failed in getOfflineCatalogSnapshot:', error);
    throw new Error('Failed to load drug catalog snapshot.', { cause: error });
  }
}

type DbExecutor = Pick<typeof db, 'select' | 'insert' | 'update'>;

async function createOrMergeInlineDrugWithExecutor(
  executor: DbExecutor,
  input: {
    genericName: string;
    activeIngredient?: string;
    strength?: string;
    dosageForm?: string;
    brand?: string;
    needsReview?: boolean;
  }
) {
  const genericName = input.genericName.trim();
  const activeIngredient = (input.activeIngredient ?? '').trim() || genericName;
  const strength = input.strength?.trim() || null;
  const dosageForm = input.dosageForm?.trim() || null;
  const brand = (input.brand ?? '').trim();

  const existing = await executor
    .select()
    .from(drugs)
    .where(
      sql`lower(${drugs.genericName}) = lower(${genericName})
        AND lower(coalesce(${drugs.strength}, '')) = lower(${strength ?? ''})
        AND lower(coalesce(${drugs.dosageForm}, '')) = lower(${dosageForm ?? ''})`
    )
    .limit(1);

  if (existing[0]) {
    const current = existing[0];
    const nextBrands = new Set(current.brands ?? []);
    if (brand) {
      nextBrands.add(brand);
    }
    const updated = await executor
      .update(drugs)
      .set({
        active: true,
        brands: Array.from(nextBrands),
        activeIngredient: current.activeIngredient || activeIngredient,
        strength: current.strength || strength,
        dosageForm: current.dosageForm || dosageForm,
        updatedAt: new Date(),
      })
      .where(eq(drugs.id, current.id))
      .returning();
    return { drug: updated[0], created: false };
  }

  const inserted = await executor
    .insert(drugs)
    .values({
      genericName,
      activeIngredient,
      strength,
      dosageForm,
      brands: brand ? [brand] : [],
      source: 'manual',
      needsReview: input.needsReview ?? true,
      active: true,
    })
    .returning();

  return { drug: inserted[0], created: true };
}

export async function createOrMergeInlineDrug(input: {
  genericName: string;
  activeIngredient?: string;
  strength?: string;
  dosageForm?: string;
  brand?: string;
  needsReview?: boolean;
}) {
  try {
    await ensureBranchesAndCatalogSeeded();
    return await createOrMergeInlineDrugWithExecutor(db, {
      ...input,
      needsReview: input.needsReview ?? true,
    });
  } catch (error) {
    console.error('Database query failed in createOrMergeInlineDrug:', error);
    throw new Error('Failed to add drug to catalog.', { cause: error });
  }
}

export async function searchLocalBrands(query: string, limit = 8) {
  try {
    await ensureBranchesAndCatalogSeeded();
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      return [];
    }

    const pattern = `%${trimmed}%`;
    const prefixPattern = `${trimmed}%`;

    const result = await db.execute<{
      drug_id: number;
      generic_name: string;
      active_ingredient: string;
      strength: string | null;
      dosage_form: string | null;
      brand_name: string;
    }>(sql`
      SELECT
        d.id AS drug_id,
        d.generic_name,
        d.active_ingredient,
        d.strength,
        d.dosage_form,
        b.brand_name
      FROM ${drugs} d
      CROSS JOIN LATERAL unnest(d.brands) AS b(brand_name)
      WHERE d.active = true
        AND b.brand_name ILIKE ${pattern}
      ORDER BY
        CASE
          WHEN lower(b.brand_name) = lower(${trimmed}) THEN 0
          WHEN b.brand_name ILIKE ${prefixPattern} THEN 1
          ELSE 2
        END,
        d.needs_review ASC,
        b.brand_name ASC
      LIMIT ${Math.min(Math.max(limit, 1), 25)}
    `);

    const deduped = [];
    const seen = new Set<string>();
    for (const r of result.rows) {
      const key = r.brand_name.toLowerCase().replace(/\s+/g, ' ').trim();
      if (seen.has(key)) continue;
      seen.add(key);
      deduped.push({
        brandName: r.brand_name,
        genericName: r.generic_name,
        activeIngredient: r.active_ingredient,
        strength: r.strength ?? undefined,
        dosageForm: r.dosage_form ?? undefined,
        drugId: r.drug_id,
        source: 'catalog' as const,
      });
    }

    return deduped;
  } catch (error) {
    console.error('Database query failed in searchLocalBrands:', error);
    throw new Error('Failed to search catalog brands.', { cause: error });
  }
}

let cachedCatalogGenerics: { expiresAt: number; names: string[] } | null = null;

export async function getCatalogGenericNames(): Promise<string[]> {
  if (cachedCatalogGenerics && cachedCatalogGenerics.expiresAt > Date.now()) {
    return cachedCatalogGenerics.names;
  }
  try {
    await ensureBranchesAndCatalogSeeded();
    const rows = await db
      .select({
        genericName: drugs.genericName,
        activeIngredient: drugs.activeIngredient,
      })
      .from(drugs)
      .where(and(eq(drugs.active, true), eq(drugs.needsReview, false)));

    const set = new Set<string>();
    for (const row of rows) {
      for (const raw of [row.genericName, row.activeIngredient]) {
        for (const part of raw.split(/[;,]/)) {
          const clean = part
            .replace(/\([^)]*\)/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
          if (clean.length >= 4 && clean.length <= 48 && !/\d/.test(clean)) {
            set.add(clean);
          }
        }
      }
    }
    const names = Array.from(set);
    cachedCatalogGenerics = {
      expiresAt: Date.now() + 2 * 60 * 1000,
      names,
    };
    return names;
  } catch (error) {
    console.error('Database query failed in getCatalogGenericNames:', error);
    return [];
  }
}

function stripCommonSaltSuffix(name: string): string {
  return name
    .replace(
      /\s+(?:besylate|besilate|hydrochloride|hcl|sodium|potassium|calcium|maleate|tartrate|succinate|fumarate|mesylate|citrate|phosphate|sulfate|sulphate|acetate|nitrate|trihydrate|monohydrate|dihydrate)\b/gi,
      ''
    )
    .replace(/\s+/g, ' ')
    .trim();
}

export async function resolveBrandToDrug(input: {
  brandName: string;
  activeIngredient: string;
  genericName?: string;
  strength?: string;
  dosageForm?: string;
  drugId?: number;
}) {
  try {
    await ensureBranchesAndCatalogSeeded();
    const brandName = input.brandName.trim();
    const rawGeneric = (input.genericName ?? '').trim() || input.activeIngredient.trim();
    const rawIngredient = input.activeIngredient.trim() || rawGeneric;
    const cleanedGeneric =
      cleanResidualProductTitle(rawGeneric) || rawGeneric;
    const baseWithoutSalt = stripCommonSaltSuffix(cleanedGeneric);
    const strength = input.strength?.trim() || undefined;
    const dosageForm = input.dosageForm?.trim() || undefined;

    if (input.drugId) {
      const existing = await db
        .select()
        .from(drugs)
        .where(eq(drugs.id, input.drugId))
        .limit(1);

      if (existing[0] && existing[0].active) {
        const current = existing[0];
        const hasBrand = (current.brands ?? []).some(
          (b) => b.toLowerCase() === brandName.toLowerCase()
        );
        if (!hasBrand && brandName) {
          const updated = await db
            .update(drugs)
            .set({
              active: true,
              brands: [...(current.brands ?? []), brandName],
              updatedAt: new Date(),
            })
            .where(eq(drugs.id, current.id))
            .returning();
          return { drug: updated[0], brandName };
        }
        return { drug: current, brandName };
      }
    }

    // 2. If this exact brand is already stored on an active catalog drug, reuse it directly
    if (brandName) {
      const brandMatches = await db
        .select()
        .from(drugs)
        .where(
          and(
            eq(drugs.active, true),
            sql`EXISTS (SELECT 1 FROM unnest(${drugs.brands}) AS b WHERE lower(b) = lower(${brandName}))`
          )
        )
        .orderBy(drugs.needsReview, drugs.id)
        .limit(1);

      if (brandMatches[0]) {
        return { drug: brandMatches[0], brandName };
      }
    }

    // 3. Match canonical active generic / activeIngredient catalog entry (e.g. "Amlodipine" row #45)
    const canonicalCandidates = await db
      .select()
      .from(drugs)
      .where(
        and(
          eq(drugs.active, true),
          or(
            sql`lower(${drugs.genericName}) = lower(${rawGeneric})`,
            sql`lower(${drugs.genericName}) = lower(${cleanedGeneric})`,
            sql`lower(${drugs.genericName}) = lower(${baseWithoutSalt})`,
            sql`lower(${drugs.activeIngredient}) = lower(${rawGeneric})`,
            sql`lower(${drugs.activeIngredient}) = lower(${cleanedGeneric})`,
            sql`lower(${drugs.activeIngredient}) = lower(${rawIngredient})`
          )
        )
      )
      .orderBy(
        drugs.needsReview,
        sql`length(${drugs.genericName}) ASC`,
        drugs.id
      )
      .limit(1);

    // 4. Cross-source equivalence match (e.g. "Amoxicillin / Clavulanic Acid" vs "Amoxicillin; Clavulanic Acid")
    let matchedCatalogRow: (typeof canonicalCandidates)[number] | undefined =
      canonicalCandidates[0];
    if (!matchedCatalogRow) {
      const targetKeys = new Set(
        [
          normalizeIngredientKey(rawGeneric),
          normalizeIngredientKey(cleanedGeneric),
          normalizeIngredientKey(baseWithoutSalt),
          normalizeIngredientKey(rawIngredient),
        ].filter(Boolean)
      );

      if (targetKeys.size > 0) {
        const firstToken =
          Array.from(targetKeys)[0]
            .split(';')[0]
            ?.split(/\s+/)[0]
            ?.trim() ?? '';
        const candidatePool = await db
          .select()
          .from(drugs)
          .where(
            and(
              eq(drugs.active, true),
              firstToken.length >= 3
                ? or(
                    ilike(drugs.genericName, `%${firstToken}%`),
                    ilike(drugs.activeIngredient, `%${firstToken}%`)
                  )
                : undefined
            )
          )
          .orderBy(
            drugs.needsReview,
            sql`length(${drugs.genericName}) ASC`,
            drugs.id
          )
          .limit(50);

        matchedCatalogRow = candidatePool.find(
          (row) =>
            targetKeys.has(normalizeIngredientKey(row.genericName)) ||
            targetKeys.has(normalizeIngredientKey(row.activeIngredient))
        );
      }
    }

    if (matchedCatalogRow) {
      const canonical = matchedCatalogRow;
      const hasBrand = (canonical.brands ?? []).some(
        (b) => b.toLowerCase() === brandName.toLowerCase()
      );
      if (!hasBrand && brandName) {
        const updated = await db
          .update(drugs)
          .set({
            brands: [...(canonical.brands ?? []), brandName],
            updatedAt: new Date(),
          })
          .where(eq(drugs.id, canonical.id))
          .returning();
        return { drug: updated[0], brandName };
      }
      return { drug: canonical, brandName };
    }

    const resolved = await createOrMergeInlineDrug({
      genericName: cleanedGeneric || rawGeneric,
      activeIngredient: rawIngredient,
      strength,
      dosageForm,
      brand: brandName,
      needsReview: true,
    });
    return { drug: resolved.drug, brandName };
  } catch (error) {
    console.error('Database query failed in resolveBrandToDrug:', error);
    throw new Error('Failed to link brand to drug catalog.', { cause: error });
  }
}

export async function listCatalogDrugs(params: {
  q?: string;
  status?: 'active' | 'inactive' | 'needs_review' | 'all';
  page?: number;
  pageSize?: number;
}) {
  try {
    await ensureBranchesAndCatalogSeeded();
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 25));
    const offset = (page - 1) * pageSize;

    const conditions = [];
    if (params.status === 'active') {
      conditions.push(eq(drugs.active, true));
    } else if (params.status === 'inactive') {
      conditions.push(eq(drugs.active, false));
    } else if (params.status === 'needs_review') {
      conditions.push(eq(drugs.needsReview, true));
    }

    const trimmed = (params.q ?? '').trim();
    if (trimmed.length > 0) {
      const pattern = `%${trimmed}%`;
      conditions.push(
        or(
          ilike(drugs.genericName, pattern),
          ilike(drugs.activeIngredient, pattern),
          ilike(drugs.strength, pattern),
          ilike(drugs.dosageForm, pattern),
          sql`array_to_string(${drugs.brands}, ' ') ILIKE ${pattern}`
        )
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const [items, countRows] = await Promise.all([
      db
        .select()
        .from(drugs)
        .where(whereClause)
        .orderBy(desc(drugs.needsReview), desc(drugs.active), drugs.genericName)
        .limit(pageSize)
        .offset(offset),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(drugs)
        .where(whereClause),
    ]);

    return {
      items,
      total: countRows[0]?.count ?? 0,
      page,
      pageSize,
    };
  } catch (error) {
    console.error('Database query failed in listCatalogDrugs:', error);
    throw new Error('Failed to load drug catalog.', { cause: error });
  }
}

export async function createCatalogDrug(input: {
  genericName: string;
  activeIngredient?: string;
  strength?: string | null;
  dosageForm?: string | null;
  brands: string[];
  active?: boolean;
  needsReview?: boolean;
}) {
  try {
    const inserted = await db
      .insert(drugs)
      .values({
        genericName: input.genericName.trim(),
        activeIngredient:
          (input.activeIngredient ?? '').trim() || input.genericName.trim(),
        strength: input.strength?.trim() || null,
        dosageForm: input.dosageForm?.trim() || null,
        brands: Array.from(new Set(input.brands.map((b) => b.trim()).filter(Boolean))),
        source: 'manual',
        needsReview: input.needsReview ?? false,
        active: input.active ?? true,
      })
      .returning();
    return inserted[0];
  } catch (error) {
    console.error('Database query failed in createCatalogDrug:', error);
    throw new Error('Failed to create catalog entry.', { cause: error });
  }
}

export async function updateCatalogDrug(
  id: number,
  input: {
    genericName?: string;
    activeIngredient?: string;
    strength?: string | null;
    dosageForm?: string | null;
    brands?: string[];
    active?: boolean;
    needsReview?: boolean;
  }
) {
  try {
    const updateData: Partial<typeof drugs.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (input.genericName !== undefined) {
      updateData.genericName = input.genericName.trim();
    }
    if (input.activeIngredient !== undefined) {
      updateData.activeIngredient = input.activeIngredient.trim();
    }
    if (input.strength !== undefined) {
      updateData.strength = input.strength?.trim() || null;
    }
    if (input.dosageForm !== undefined) {
      updateData.dosageForm = input.dosageForm?.trim() || null;
    }
    if (input.brands !== undefined) {
      updateData.brands = Array.from(
        new Set(input.brands.map((b) => b.trim()).filter(Boolean))
      );
    }
    if (input.active !== undefined) {
      updateData.active = input.active;
    }
    if (input.needsReview !== undefined) {
      updateData.needsReview = input.needsReview;
    }

    const updated = await db
      .update(drugs)
      .set(updateData)
      .where(eq(drugs.id, id))
      .returning();

    return updated[0] ?? null;
  } catch (error) {
    console.error('Database query failed in updateCatalogDrug:', error);
    throw new Error('Failed to update catalog entry.', { cause: error });
  }
}

export async function importCatalogSeedRows(rows: ParsedSeedCsvRow[]) {
  try {
    await ensureBranchesAndCatalogSeeded();
    let inserted = 0;
    let updated = 0;
    let skipped = 0;

    for (const row of rows) {
      if (!row.genericName) {
        skipped++;
        continue;
      }

      const existing = await db
        .select()
        .from(drugs)
        .where(sql`lower(${drugs.genericName}) = lower(${row.genericName})`)
        .limit(1);

      if (existing[0]) {
        const mergedBrands = Array.from(
          new Set([...(existing[0].brands ?? []), ...row.brands])
        );
        await db
          .update(drugs)
          .set({
            activeIngredient:
              existing[0].activeIngredient || row.activeIngredient,
            brands: mergedBrands,
            updatedAt: new Date(),
          })
          .where(eq(drugs.id, existing[0].id));
        updated++;
      } else {
        await db.insert(drugs).values({
          genericName: row.genericName,
          activeIngredient: row.activeIngredient,
          brands: row.brands,
          source: 'csv_import',
          active: true,
        });
        inserted++;
      }
    }

    cachedCatalogGenerics = null;
    return { inserted, updated, skipped };
  } catch (error) {
    console.error('Database query failed in importCatalogSeedRows:', error);
    throw new Error('Failed to import CSV rows.', { cause: error });
  }
}

export async function matchDrugNamesAgainstNafdacGreenbook(
  rawNames: string[]
): Promise<NafdacBulkMatchItem[]> {
  await ensureBranchesAndCatalogSeeded();

  const uniqueNames: string[] = [];
  const seenInput = new Set<string>();
  for (const raw of rawNames) {
    const clean = raw.replace(/\s+/g, ' ').trim();
    const key = clean.toLowerCase();
    if (!clean || seenInput.has(key)) continue;
    seenInput.add(key);
    uniqueNames.push(clean);
  }
  if (uniqueNames.length === 0) return [];

  const nafdacRows = await db
    .select({
      genericName: drugs.genericName,
      activeIngredient: drugs.activeIngredient,
      strength: drugs.strength,
      dosageForm: drugs.dosageForm,
      brands: drugs.brands,
    })
    .from(drugs)
    .where(and(eq(drugs.active, true), eq(drugs.source, 'nafdac_greenbook')));

  function findLocalNafdacMatch(uploadedName: string): {
    genericName: string;
    activeIngredient: string;
    matchedBrandName: string;
    strength: string | null;
    dosageForm: string | null;
    score: number;
  } | null {
    const lower = uploadedName.toLowerCase();

    // Check direct generic match in local NAFDAC Greenbook rows
    for (const row of nafdacRows) {
      const cleanGeneric = extractCleanGenericFromNafdacIngredient(
        row.activeIngredient || row.genericName
      );
      if (
        row.genericName.toLowerCase() === lower ||
        cleanGeneric.toLowerCase() === lower
      ) {
        return {
          genericName: cleanGeneric,
          activeIngredient: row.activeIngredient || row.genericName,
          matchedBrandName: row.brands[0] ?? row.genericName,
          strength: row.strength ?? null,
          dosageForm: row.dosageForm ?? null,
          score: 180,
        };
      }
    }

    let best: {
      genericName: string;
      activeIngredient: string;
      matchedBrandName: string;
      strength: string | null;
      dosageForm: string | null;
      score: number;
    } | null = null;

    for (const row of nafdacRows) {
      for (const brand of row.brands ?? []) {
        const score = scoreNafdacGreenbookBrandCandidate(
          {
            brandName: brand,
            genericName: row.genericName,
            activeIngredient: row.activeIngredient,
            strength: row.strength,
            dosageForm: row.dosageForm,
          },
          uploadedName
        );
        if (score >= 45 && (!best || score > best.score)) {
          best = {
            genericName: extractCleanGenericFromNafdacIngredient(
              row.activeIngredient || row.genericName
            ),
            activeIngredient: row.activeIngredient || row.genericName,
            matchedBrandName: brand,
            strength: row.strength ?? null,
            dosageForm: row.dosageForm ?? null,
            score,
          };
        }
      }
    }

    return best;
  }

  const results = new Array<NafdacBulkMatchItem>(uniqueNames.length);
  const concurrency = 5;

  for (let i = 0; i < uniqueNames.length; i += concurrency) {
    const batch = uniqueNames.slice(i, i + concurrency);
    await Promise.all(
      batch.map(async (uploadedName, offset) => {
        const idx = i + offset;
        const localMatch = findLocalNafdacMatch(uploadedName);

        if (localMatch && localMatch.score >= 160) {
          results[idx] = {
            uploadedName,
            matched: true,
            genericName: localMatch.genericName,
            activeIngredient: localMatch.activeIngredient,
            matchedBrandName: localMatch.matchedBrandName,
            strength: localMatch.strength,
            dosageForm: localMatch.dosageForm,
            nafdacRegNo: null,
            source: 'nafdac_greenbook',
          };
          return;
        }

        const liveMatch = await searchNafdacGreenbookForBrand(uploadedName);
        if (liveMatch) {
          results[idx] = {
            uploadedName,
            matched: true,
            genericName: liveMatch.genericName,
            activeIngredient: liveMatch.activeIngredient,
            matchedBrandName: liveMatch.brandName,
            strength: liveMatch.strength ?? null,
            dosageForm: liveMatch.dosageForm ?? null,
            nafdacRegNo: liveMatch.nafdacRegNo ?? null,
            source: 'nafdac_greenbook',
          };
          return;
        }

        if (localMatch) {
          results[idx] = {
            uploadedName,
            matched: true,
            genericName: localMatch.genericName,
            activeIngredient: localMatch.activeIngredient,
            matchedBrandName: localMatch.matchedBrandName,
            strength: localMatch.strength,
            dosageForm: localMatch.dosageForm,
            nafdacRegNo: null,
            source: 'nafdac_greenbook',
          };
          return;
        }

        results[idx] = buildUnmatchedNafdacBulkItem(uploadedName);
      })
    );
  }

  return results;
}

export async function importMatchedNafdacCatalogItems(
  items: NafdacBulkMatchItem[]
): Promise<{
  inserted: number;
  updated: number;
  skipped: number;
  matchedCount: number;
  fallbackCount: number;
}> {
  try {
    await ensureBranchesAndCatalogSeeded();
    let inserted = 0;
    let updated = 0;
    let skipped = 0;
    let matchedCount = 0;
    let fallbackCount = 0;

    for (const item of items) {
      const genericName = item.genericName.replace(/\s+/g, ' ').trim();
      const uploadedName = item.uploadedName.replace(/\s+/g, ' ').trim();
      if (!genericName) {
        skipped++;
        continue;
      }

      const activeIngredient =
        item.activeIngredient.replace(/\s+/g, ' ').trim() || genericName;
      const strength = item.strength?.trim() || null;
      const dosageForm = item.dosageForm?.trim() || null;
      const isMatched = Boolean(item.matched);
      const brandAlias = resolveBrandAliasForMatchedItem({
        matched: isMatched,
        uploadedName,
        genericName,
        matchedBrandName: item.matchedBrandName,
      });

      if (isMatched) matchedCount++;
      else fallbackCount++;

      // Find an existing matching generic entry (either exact genericName or clean base generic)
      const candidates = await db
        .select()
        .from(drugs)
        .where(
          or(
            sql`lower(${drugs.genericName}) = lower(${genericName})`,
            sql`lower(${drugs.activeIngredient}) = lower(${activeIngredient})`,
            sql`lower(${drugs.genericName}) = lower(${activeIngredient})`
          )
        )
        .orderBy(drugs.needsReview, drugs.id)
        .limit(10);

      const existing =
        candidates.find(
          (c) =>
            (c.strength ?? null) === strength &&
            (c.dosageForm ?? null) === dosageForm
        ) ??
        candidates.find((c) => !c.strength && !c.dosageForm) ??
        candidates[0] ??
        null;

      if (existing) {
        const existingBrands = existing.brands ?? [];
        const hasAlias =
          brandAlias !== null &&
          existingBrands.some((b) => b.toLowerCase() === brandAlias.toLowerCase());
        const nextBrands =
          brandAlias && !hasAlias ? [...existingBrands, brandAlias] : existingBrands;
        const nextStrength = existing.strength ?? strength;
        const nextDosageForm = existing.dosageForm ?? dosageForm;
        const changed =
          !existing.active ||
          nextBrands.length !== existingBrands.length ||
          nextStrength !== existing.strength ||
          nextDosageForm !== existing.dosageForm;

        if (changed) {
          await db
            .update(drugs)
            .set({
              active: true,
              activeIngredient: existing.activeIngredient || activeIngredient,
              strength: nextStrength,
              dosageForm: nextDosageForm,
              brands: nextBrands,
              updatedAt: new Date(),
            })
            .where(eq(drugs.id, existing.id));
          updated++;
        } else {
          skipped++;
        }
      } else {
        await db.insert(drugs).values({
          genericName,
          activeIngredient,
          strength,
          dosageForm,
          brands: brandAlias ? [brandAlias] : [],
          source: isMatched ? 'nafdac_greenbook' : 'bulk_upload',
          needsReview: !isMatched,
          active: true,
        });
        inserted++;
      }
    }

    cachedCatalogGenerics = null;
    return { inserted, updated, skipped, matchedCount, fallbackCount };
  } catch (error) {
    console.error('Database query failed in importMatchedNafdacCatalogItems:', error);
    throw new Error('Failed to import matched drugs into catalog.', { cause: error });
  }
}

export async function createDrugRequest(input: {
  branchId: number;
  drugId: number;
  inlineDrug?: {
    genericName: string;
    activeIngredient?: string;
    strength?: string;
    dosageForm?: string;
    brand?: string;
  } | null;
  strength?: string | null;
  dosageForm?: string | null;
  requestedBrandText?: string | null;
  reason: RequestReason;
  alternativeAccepted?: boolean | null;
  quantityRequested?: number | null;
  notes?: string | null;
  createdByUid: string;
  createdByLabel?: string | null;
  clientRequestId?: string | null;
  clientCreatedAt?: Date | null;
}) {
  try {
    const clientRequestId = input.clientRequestId?.trim() || null;

    await ensureBranchesAndCatalogSeeded();

    return await db.transaction(async (tx) => {
      const branchRow = await tx
        .select()
        .from(branches)
        .where(eq(branches.id, input.branchId))
        .limit(1);

      if (!branchRow[0]) {
        throw new Error('Invalid branch selected.');
      }

      if (clientRequestId) {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtext(${clientRequestId}))`
        );

        const existingRows = await tx
          .select({
            request: drugRequests,
            branchName: branches.name,
            genericName: drugs.genericName,
            activeIngredient: drugs.activeIngredient,
          })
          .from(drugRequests)
          .innerJoin(branches, eq(drugRequests.branchId, branches.id))
          .innerJoin(drugs, eq(drugRequests.drugId, drugs.id))
          .where(eq(drugRequests.clientRequestId, clientRequestId))
          .limit(1);

        if (existingRows[0]) {
          return {
            ...existingRows[0].request,
            reason: normalizeReasonLabel(existingRows[0].request.reason),
            branchName: existingRows[0].branchName,
            genericName: existingRows[0].genericName,
            activeIngredient: existingRows[0].activeIngredient,
            deduplicated: true,
          };
        }
      }

      let resolvedDrugId = input.drugId;
      let drugRow =
        resolvedDrugId > 0
          ? (
              await tx
                .select()
                .from(drugs)
                .where(eq(drugs.id, resolvedDrugId))
                .limit(1)
            )[0]
          : undefined;

      if (!drugRow && input.inlineDrug?.genericName?.trim()) {
        const inlineResult = await createOrMergeInlineDrugWithExecutor(tx, {
          genericName: input.inlineDrug.genericName,
          activeIngredient: input.inlineDrug.activeIngredient,
          strength: input.inlineDrug.strength ?? input.strength ?? undefined,
          dosageForm: input.inlineDrug.dosageForm ?? input.dosageForm ?? undefined,
          brand: input.inlineDrug.brand ?? input.requestedBrandText ?? undefined,
          needsReview: true,
        });
        drugRow = inlineResult.drug;
        resolvedDrugId = inlineResult.drug.id;
      }

      if (!drugRow) {
        throw new Error('Selected drug was not found in the catalog.');
      }

      const inferred = inferStrengthAndFormFromBrands(drugRow.brands ?? []);
      const resolvedStrength =
        input.strength?.trim() || drugRow.strength || inferred.strength || null;
      const resolvedForm =
        input.dosageForm?.trim() || drugRow.dosageForm || inferred.dosageForm || null;
      const cleanQty =
        typeof input.quantityRequested === 'number' &&
        Number.isInteger(input.quantityRequested) &&
        input.quantityRequested > 0
          ? input.quantityRequested
          : null;

      const insertValues: typeof drugRequests.$inferInsert = {
        branchId: input.branchId,
        drugId: resolvedDrugId,
        strength: resolvedStrength,
        dosageForm: resolvedForm,
        requestedBrandText: input.requestedBrandText?.trim() || null,
        reason: input.reason,
        alternativeAccepted:
          typeof input.alternativeAccepted === 'boolean'
            ? input.alternativeAccepted
            : null,
        quantityRequested: cleanQty,
        notes: input.notes?.trim() || null,
        createdByUid: input.createdByUid,
        createdByLabel: input.createdByLabel?.trim() || null,
        clientRequestId,
        ...(input.clientCreatedAt ? { createdAt: input.clientCreatedAt } : {}),
      };

      const inserted = await tx
        .insert(drugRequests)
        .values(insertValues)
        .returning();

      return {
        ...inserted[0],
        branchName: branchRow[0].name,
        genericName: drugRow.genericName,
        activeIngredient: drugRow.activeIngredient,
        deduplicated: false,
      };
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message === 'Invalid branch selected.' ||
        error.message === 'Selected drug was not found in the catalog.')
    ) {
      throw error;
    }
    console.error('Database query failed in createDrugRequest:', error);
    throw new Error('Failed to save drug request.', { cause: error });
  }
}

export async function listRecentRequests(params: {
  branchId?: number;
  reason?: string;
  search?: string;
  fromDate?: Date;
  toDate?: Date;
  limit?: number;
}) {
  try {
    const conditions = [];
    if (params.branchId) {
      conditions.push(eq(drugRequests.branchId, params.branchId));
    }
    if (params.reason && params.reason !== 'all') {
      if (params.reason === 'Brand not available') {
        conditions.push(
          or(
            eq(drugRequests.reason, 'Brand not available'),
            eq(drugRequests.reason, 'Brand unavailable')
          )
        );
      } else {
        conditions.push(eq(drugRequests.reason, params.reason));
      }
    }
    if (params.fromDate) {
      conditions.push(gte(drugRequests.createdAt, params.fromDate));
    }
    if (params.toDate) {
      conditions.push(lte(drugRequests.createdAt, params.toDate));
    }

    const trimmed = (params.search ?? '').trim();
    if (trimmed.length > 0) {
      const pattern = `%${trimmed}%`;
      conditions.push(
        or(
          ilike(drugs.genericName, pattern),
          ilike(drugRequests.strength, pattern),
          ilike(drugRequests.dosageForm, pattern),
          ilike(drugRequests.requestedBrandText, pattern),
          ilike(drugRequests.notes, pattern)
        )
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const rows = await db
      .select({
        id: drugRequests.id,
        branchId: drugRequests.branchId,
        branchName: branches.name,
        drugId: drugRequests.drugId,
        genericName: drugs.genericName,
        activeIngredient: drugs.activeIngredient,
        strength: sql<string | null>`COALESCE(${drugRequests.strength}, ${drugs.strength})`,
        dosageForm: sql<string | null>`COALESCE(${drugRequests.dosageForm}, ${drugs.dosageForm})`,
        requestedBrandText: drugRequests.requestedBrandText,
        reason: drugRequests.reason,
        alternativeAccepted: drugRequests.alternativeAccepted,
        quantityRequested: drugRequests.quantityRequested,
        notes: drugRequests.notes,
        createdByUid: drugRequests.createdByUid,
        createdByLabel: drugRequests.createdByLabel,
        editedByLabel: drugRequests.editedByLabel,
        createdAt: drugRequests.createdAt,
        lastEditedAt: drugRequests.lastEditedAt,
      })
      .from(drugRequests)
      .innerJoin(branches, eq(drugRequests.branchId, branches.id))
      .innerJoin(drugs, eq(drugRequests.drugId, drugs.id))
      .where(whereClause)
      .orderBy(desc(drugRequests.createdAt), desc(drugRequests.id))
      .limit(Math.min(Math.max(params.limit ?? 50, 1), 200));

    return rows.map((row) => ({
      ...row,
      reason: normalizeReasonLabel(row.reason),
    }));
  } catch (error) {
    console.error('Database query failed in listRecentRequests:', error);
    throw new Error('Failed to load recent requests.', { cause: error });
  }
}

export async function getDrugRequestById(id: number) {
  try {
    const rows = await db
      .select()
      .from(drugRequests)
      .where(eq(drugRequests.id, id))
      .limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database query failed in getDrugRequestById:', error);
    throw new Error('Failed to load request.', { cause: error });
  }
}

export async function updateDrugRequest(
  id: number,
  input: {
    drugId?: number;
    strength?: string | null;
    dosageForm?: string | null;
    requestedBrandText?: string | null;
    reason?: RequestReason;
    alternativeAccepted?: boolean | null;
    quantityRequested?: number | null;
    notes?: string | null;
    editedByLabel?: string | null;
  }
) {
  try {
    const updatePayload: Partial<typeof drugRequests.$inferInsert> = {
      lastEditedAt: new Date(),
    };

    if (input.drugId !== undefined) {
      const drugRow = await db
        .select({ id: drugs.id })
        .from(drugs)
        .where(eq(drugs.id, input.drugId))
        .limit(1);
      if (!drugRow[0]) {
        throw new Error('Selected drug was not found in the catalog.');
      }
      updatePayload.drugId = input.drugId;
    }
    if (input.strength !== undefined) {
      updatePayload.strength = input.strength?.trim() || null;
    }
    if (input.dosageForm !== undefined) {
      updatePayload.dosageForm = input.dosageForm?.trim() || null;
    }
    if (input.requestedBrandText !== undefined) {
      updatePayload.requestedBrandText =
        input.requestedBrandText?.trim() || null;
    }
    if (input.reason !== undefined) {
      updatePayload.reason = input.reason;
    }
    if (input.alternativeAccepted !== undefined) {
      updatePayload.alternativeAccepted = input.alternativeAccepted;
    }
    if (input.quantityRequested !== undefined) {
      updatePayload.quantityRequested =
        typeof input.quantityRequested === 'number' &&
        Number.isInteger(input.quantityRequested) &&
        input.quantityRequested > 0
          ? input.quantityRequested
          : null;
    }
    if (input.notes !== undefined) {
      updatePayload.notes = input.notes?.trim() || null;
    }
    if (input.editedByLabel !== undefined) {
      updatePayload.editedByLabel = input.editedByLabel?.trim() || null;
    }

    const updated = await db
      .update(drugRequests)
      .set(updatePayload)
      .where(eq(drugRequests.id, id))
      .returning();

    return updated[0] ?? null;
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === 'Selected drug was not found in the catalog.'
    ) {
      throw error;
    }
    console.error('Database query failed in updateDrugRequest:', error);
    throw new Error('Failed to update drug request.', { cause: error });
  }
}

export async function deleteDrugRequest(id: number) {
  try {
    const deleted = await db
      .delete(drugRequests)
      .where(eq(drugRequests.id, id))
      .returning();
    return deleted[0] ?? null;
  } catch (error) {
    console.error('Database query failed in deleteDrugRequest:', error);
    throw new Error('Failed to delete drug request.', { cause: error });
  }
}

function buildReportFilterConditions(filters: {
  fromDate: Date;
  toDate: Date;
  branchId?: number;
  reason?: string;
}) {
  const conditions = [
    gte(drugRequests.createdAt, filters.fromDate),
    lte(drugRequests.createdAt, filters.toDate),
  ];
  if (filters.branchId) {
    conditions.push(eq(drugRequests.branchId, filters.branchId));
  }
  if (filters.reason && filters.reason !== 'all') {
    if (filters.reason === 'Brand not available') {
      conditions.push(
        or(
          eq(drugRequests.reason, 'Brand not available'),
          eq(drugRequests.reason, 'Brand unavailable')
        )!
      );
    } else {
      conditions.push(eq(drugRequests.reason, filters.reason));
    }
  }
  return and(...conditions);
}

export async function getMonthlyReportSummary(filters: {
  fromDate: Date;
  toDate: Date;
  branchId?: number;
  reason?: string;
}): Promise<{
  rows: SummaryReportRow[];
  brandRows: BrandReportRow[];
  totalRequests: number;
  uniqueDrugs: number;
  totalQuantity: number;
  entriesWithoutQuantity: number;
  brandRequestCount: number;
  alternativeAcceptedCount: number;
  topReason: string | null;
}> {
  try {
    const whereClause = buildReportFilterConditions(filters);

    const rawItems = await db
      .select({
        id: drugRequests.id,
        branchName: branches.name,
        genericName: drugs.genericName,
        strength: sql<string | null>`COALESCE(${drugRequests.strength}, ${drugs.strength})`,
        dosageForm: sql<string | null>`COALESCE(${drugRequests.dosageForm}, ${drugs.dosageForm})`,
        activeIngredient: drugs.activeIngredient,
        requestedBrandText: drugRequests.requestedBrandText,
        reason: drugRequests.reason,
        alternativeAccepted: drugRequests.alternativeAccepted,
        quantityRequested: drugRequests.quantityRequested,
        createdAt: drugRequests.createdAt,
      })
      .from(drugRequests)
      .innerJoin(branches, eq(drugRequests.branchId, branches.id))
      .innerJoin(drugs, eq(drugRequests.drugId, drugs.id))
      .where(whereClause);

    const rows = aggregateRequestsForReport(rawItems);
    const brandRows = aggregateBrandsForReport(rawItems);

    const totalRequests = rows.reduce((sum, r) => sum + r.requestCount, 0);
    const uniqueDrugs = rows.length;
    const totalQuantity = rows.reduce((sum, r) => sum + r.totalQuantity, 0);
    const entriesWithoutQuantity = rows.reduce(
      (sum, r) => sum + r.entriesWithoutQuantity,
      0
    );
    const brandRequestCount = rows.reduce(
      (sum, r) => sum + r.brandRequestCount,
      0
    );
    const alternativeAcceptedCount = rows.reduce(
      (sum, r) => sum + r.alternativeAcceptedCount,
      0
    );

    const reasonCounts = new Map<string, number>();
    for (const r of rows) {
      for (const item of r.byReason) {
        reasonCounts.set(item.label, (reasonCounts.get(item.label) ?? 0) + item.count);
      }
    }
    let topReason: string | null = null;
    let topReasonCount = 0;
    for (const [reason, count] of reasonCounts.entries()) {
      if (count > topReasonCount) {
        topReasonCount = count;
        topReason = reason;
      }
    }

    return {
      rows,
      brandRows,
      totalRequests,
      uniqueDrugs,
      totalQuantity,
      entriesWithoutQuantity,
      brandRequestCount,
      alternativeAcceptedCount,
      topReason,
    };
  } catch (error) {
    console.error('Database query failed in getMonthlyReportSummary:', error);
    throw new Error('Failed to generate monthly report.', { cause: error });
  }
}

export async function getRawReportRows(filters: {
  fromDate: Date;
  toDate: Date;
  branchId?: number;
  reason?: string;
}): Promise<RawReportRow[]> {
  try {
    const whereClause = buildReportFilterConditions(filters);

    const rows = await db
      .select({
        id: drugRequests.id,
        createdAt: drugRequests.createdAt,
        branchName: branches.name,
        genericName: drugs.genericName,
        strength: sql<string | null>`COALESCE(${drugRequests.strength}, ${drugs.strength})`,
        dosageForm: sql<string | null>`COALESCE(${drugRequests.dosageForm}, ${drugs.dosageForm})`,
        activeIngredient: drugs.activeIngredient,
        requestedBrandText: drugRequests.requestedBrandText,
        reason: drugRequests.reason,
        alternativeAccepted: drugRequests.alternativeAccepted,
        quantityRequested: drugRequests.quantityRequested,
        notes: drugRequests.notes,
        editedByLabel: drugRequests.editedByLabel,
        lastEditedAt: drugRequests.lastEditedAt,
      })
      .from(drugRequests)
      .innerJoin(branches, eq(drugRequests.branchId, branches.id))
      .innerJoin(drugs, eq(drugRequests.drugId, drugs.id))
      .where(whereClause)
      .orderBy(desc(drugRequests.createdAt), desc(drugRequests.id));

    return rows.map((r) => ({
      id: r.id,
      createdAt:
        r.createdAt instanceof Date
          ? r.createdAt.toISOString()
          : new Date(r.createdAt).toISOString(),
      branchName: r.branchName,
      genericName: r.genericName,
      strength: r.strength,
      dosageForm: r.dosageForm,
      activeIngredient: r.activeIngredient,
      requestedBrandText: r.requestedBrandText,
      reason: normalizeReasonLabel(r.reason),
      alternativeAccepted: r.alternativeAccepted,
      quantityRequested: r.quantityRequested,
      notes: r.notes,
      editedByLabel: r.editedByLabel,
      lastEditedAt: r.lastEditedAt
        ? r.lastEditedAt instanceof Date
          ? r.lastEditedAt.toISOString()
          : new Date(r.lastEditedAt).toISOString()
        : null,
    }));
  } catch (error) {
    console.error('Database query failed in getRawReportRows:', error);
    throw new Error('Failed to export raw requests.', { cause: error });
  }
}

export async function listAllUsers() {
  try {
    return await db
      .select({
        id: users.id,
        uid: users.uid,
        email: users.email,
        displayName: users.displayName,
        role: users.role,
        createdAt: users.createdAt,
      })
      .from(users)
      .orderBy(users.createdAt);
  } catch (error) {
    console.error('Database query failed in listAllUsers:', error);
    throw new Error('Failed to list staff accounts.', { cause: error });
  }
}

export async function updateUserRole(userId: number, role: 'admin' | 'pharmacist') {
  try {
    const updated = await db
      .update(users)
      .set({ role })
      .where(eq(users.id, userId))
      .returning();
    return updated[0] ?? null;
  } catch (error) {
    console.error('Database query failed in updateUserRole:', error);
    throw new Error('Failed to update staff role.', { cause: error });
  }
}
