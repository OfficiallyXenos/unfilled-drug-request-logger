import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { sql } from 'drizzle-orm';
import { db } from './index.ts';
import { branches, drugs } from './schema.ts';

interface SeedDrug {
  genericName: string;
  activeIngredient: string;
  brands: string[];
  source: string;
}

export async function runSeed() {
  console.log('Seeding branches...');
  await db
    .insert(branches)
    .values([
      { slug: 'awotan', name: 'Awotan' },
      { slug: 'alapata', name: 'Alapata' },
    ])
    .onConflictDoNothing({ target: branches.slug });

  const seedPath = resolve(process.cwd(), 'src/db/nafdac-seed.json');
  const raw = readFileSync(seedPath, 'utf-8');
  const seedDrugs: SeedDrug[] = JSON.parse(raw);

  const existingCountResult = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(drugs);
  const existingCount = existingCountResult[0]?.count ?? 0;

  if (existingCount > 0) {
    console.log(`Catalog already has ${existingCount} drugs; skipping duplicate seed.`);
    return;
  }

  console.log(`Seeding ${seedDrugs.length} drugs from NAFDAC Greenbook dataset...`);
  const batchSize = 200;
  for (let i = 0; i < seedDrugs.length; i += batchSize) {
    const batch = seedDrugs.slice(i, i + batchSize).map((item) => ({
      genericName: item.genericName.trim(),
      activeIngredient: item.activeIngredient.trim(),
      brands: item.brands,
      source: item.source || 'nafdac_greenbook',
      active: true,
    }));
    await db.insert(drugs).values(batch);
  }
  console.log('Database seed complete.');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runSeed()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exit(1);
    });
}
