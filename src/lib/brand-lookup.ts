import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

export type OnlineBrandSource =
  | 'nafdac_greenbook'
  | 'healthplus_ng'
  | 'supermart_ng'
  | 'vitabiotics'
  | 'emc_uk'
  | 'nih_dsld'
  | 'openfda'
  | 'web_search';

export interface OnlineBrandMatch {
  brandName: string;
  genericName: string;
  activeIngredient: string;
  strength?: string;
  dosageForm?: string;
  nafdacRegNo?: string;
  source: OnlineBrandSource;
}

interface NafdacRow {
  product_name?: string;
  strength?: string;
  NAFDAC?: string;
  product_category_id?: number;
  category_name?: string;
  ingredient_name?: string;
  form_name?: string;
  ingredient?: { ingredient_name?: string } | null;
  form?: { name?: string } | null;
  product_category?: { name?: string } | null;
}

interface NafdacResponse {
  data?: NafdacRow[];
}

interface ShopifySuggestProduct {
  title?: string;
  type?: string;
  vendor?: string;
  tags?: string[];
  body?: string;
  url?: string;
}

interface ShopifySuggestResponse {
  resources?: {
    results?: {
      products?: ShopifySuggestProduct[];
    };
  };
}

interface NihDsldHit {
  _source?: {
    fullName?: string;
    brandName?: string;
    physicalState?: { langualCodeDescription?: string } | null;
    allIngredients?: Array<{ name?: string }>;
  };
}

interface NihDsldResponse {
  hits?: NihDsldHit[];
}

interface OpenFdaResult {
  brand_name?: string;
  generic_name?: string;
  dosage_form?: string;
  active_ingredients?: Array<{ name?: string; strength?: string }>;
}

interface OpenFdaResponse {
  results?: OpenFdaResult[];
}

const STOP_WORDS = new Set([
  'for',
  'the',
  'and',
  'with',
  'of',
  'in',
  'on',
  'to',
  'men',
  'mens',
  "men's",
  'women',
  'womens',
  "women's",
  'plus',
  'tablet',
  'tablets',
  'tabs',
  'tab',
  'capsule',
  'capsules',
  'caps',
  'cap',
  'syrup',
  'drops',
  'multivitamin',
  'multivitamins',
  'vitamin',
  'vitamins',
  'supplement',
  'supplements',
  'formula',
  'original',
  'max',
  'extra',
  'mg',
  'ml',
]);

const KNOWN_SUPPLEMENT_ACTIVES = [
  'Saw Palmetto',
  'Lutein',
  'Lycopene',
  'Alpha Lipoic Acid',
  'Resveratrol',
  'Coenzyme Q10',
  'Co-Q10',
  'CoQ10',
  'L-Carnitine',
  'L-Arginine',
  'Siberian Ginseng',
  'Ginseng',
  'Omega-3',
  'Omega 3',
  'Fish Oil',
  'DHA',
  'EPA',
  'Folic Acid',
  'Vitamin A',
  'Vitamin B1',
  'Vitamin B2',
  'Vitamin B3',
  'Vitamin B6',
  'Vitamin B12',
  'Vitamin C',
  'Vitamin D3',
  'Vitamin D',
  'Vitamin E',
  'Biotin',
  'Iron',
  'Zinc',
  'Calcium',
  'Magnesium',
  'Selenium',
  'Manganese',
  'Iodine',
  'Copper',
  'Chromium',
  'Ginkgo Biloba',
  'Ashwagandha',
  'Glucosamine',
  'Chondroitin',
  'Collagen',
  'Probiotics',
  'Inositol',
  'Choline',
];

const MANUFACTURER_WORDS = new Set([
  'teva',
  'emzor',
  'fidson',
  'pfizer',
  'gsk',
  'glaxosmithkline',
  'sandoz',
  'accord',
  'actavis',
  'zentiva',
  'aurobindo',
  'mylan',
  'viatris',
  'novartis',
  'sanofi',
  'cipla',
  'ranbaxy',
  'shalina',
  'swipha',
  'juhel',
  'neimeth',
  'evans',
  'dawa',
  'hovid',
  'alkem',
  'torrent',
  'astrazeneca',
  'bayer',
  'merck',
  'roche',
  'bristol',
  'bms',
  'beecham',
  'geneith',
  'vixa',
  'mca',
  'may',
  'baker',
  'orange',
  'drugs',
  'pharma',
  'ethics',
  'healthplus',
  'pharmacy',
  'supermart',
  'care',
  'nigeria',
  'uk',
  'ltd',
  'inc',
  'blister',
  'blisters',
  'pack',
  'bottle',
  'sachet',
  'sachets',
]);

const BUILTIN_COMMON_GENERICS = [
  'Artemether; Lumefantrine',
  'Amoxicillin; Clavulanic Acid',
  'Ampicillin; Cloxacillin',
  'Sulfamethoxazole; Trimethoprim',
  'Telmisartan; Amlodipine',
  'Valsartan; Amlodipine',
  'Amlodipine',
  'Levamlodipine',
  'Paracetamol',
  'Acetaminophen',
  'Ibuprofen',
  'Diclofenac',
  'Naproxen',
  'Piroxicam',
  'Meloxicam',
  'Celecoxib',
  'Tramadol',
  'Amoxicillin',
  'Ampicillin',
  'Cloxacillin',
  'Azithromycin',
  'Ciprofloxacin',
  'Levofloxacin',
  'Ofloxacin',
  'Moxifloxacin',
  'Cefuroxime',
  'Ceftriaxone',
  'Cefixime',
  'Cephalexin',
  'Chloramphenicol',
  'Metronidazole',
  'Doxycycline',
  'Erythromycin',
  'Clarithromycin',
  'Clindamycin',
  'Fluconazole',
  'Ketoconazole',
  'Clotrimazole',
  'Nystatin',
  'Acyclovir',
  'Albendazole',
  'Mebendazole',
  'Ivermectin',
  'Metformin',
  'Glimepiride',
  'Glibenclamide',
  'Gliclazide',
  'Sitagliptin',
  'Vildagliptin',
  'Empagliflozin',
  'Dapagliflozin',
  'Lisinopril',
  'Enalapril',
  'Ramipril',
  'Perindopril',
  'Losartan',
  'Valsartan',
  'Telmisartan',
  'Irbesartan',
  'Olmesartan',
  'Nifedipine',
  'Atenolol',
  'Bisoprolol',
  'Metoprolol',
  'Propranolol',
  'Carvedilol',
  'Hydrochlorothiazide',
  'Furosemide',
  'Spironolactone',
  'Atorvastatin',
  'Rosuvastatin',
  'Simvastatin',
  'Clopidogrel',
  'Aspirin',
  'Warfarin',
  'Rivaroxaban',
  'Apixaban',
  'Omeprazole',
  'Esomeprazole',
  'Pantoprazole',
  'Rabeprazole',
  'Lansoprazole',
  'Famotidine',
  'Loratadine',
  'Desloratadine',
  'Cetirizine',
  'Levocetirizine',
  'Fexofenadine',
  'Chlorpheniramine',
  'Promethazine',
  'Montelukast',
  'Salbutamol',
  'Budesonide',
  'Fluticasone',
  'Prednisolone',
  'Dexamethasone',
  'Hydrocortisone',
  'Amitriptyline',
  'Sertraline',
  'Fluoxetine',
  'Escitalopram',
  'Citalopram',
  'Carbamazepine',
  'Gabapentin',
  'Pregabalin',
  'Levothyroxine',
  'Sildenafil',
  'Tadalafil',
  'Tamsulosin',
  'Finasteride',
  'Ondansetron',
  'Metoclopramide',
  'Loperamide',
  'Domperidone',
  'Hyoscine',
  'Mupirocin',
  'Gentamicin',
  'Ciprofloxacin',
  'Timolol',
  'Latanoprost',
  'Levonorgestrel',
  'Misoprostol',
  'Oxytocin',
  'Tranexamic Acid',
  'Folic Acid',
  'Ferrous Sulfate',
  'Ascorbic Acid',
];

const NAFDAC_EXCLUDED_CATEGORIES = new Set([
  'cosmetics',
  'food',
  'water',
  'chemicals',
  'pesticides',
  'agrochemicals',
  'medical devices',
]);

const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 250;
const searchCache = new Map<
  string,
  { expiresAt: number; results: OnlineBrandMatch[] }
>();

let geminiClient: GoogleGenAI | null | undefined;

function getGeminiClient(): GoogleGenAI | null {
  if (geminiClient !== undefined) return geminiClient;
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    geminiClient = null;
    return null;
  }
  geminiClient = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  return geminiClient;
}

export function clearBrandLookupCache(): void {
  searchCache.clear();
}

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_m, code) => {
      const n = Number(code);
      return Number.isFinite(n) ? String.fromCharCode(n) : ' ';
    });
}

export function stripHtml(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/['’]/g, '')
    .split(/[^a-z0-9+]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
}

function getAnchorTokens(query: string): string[] {
  const all = tokenize(query);
  const anchors = all.filter((t) => !STOP_WORDS.has(t) && t.length >= 3);
  return anchors.length > 0 ? anchors : all;
}

function extractStrength(text: string): string | undefined {
  const match = text.match(
    /\b(\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|iu|%)(?:\s*\/\s*\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|iu|%))?)\b/i
  );
  return match ? match[1].replace(/\s+/g, '') : undefined;
}

function extractDosageForm(text: string): string | undefined {
  const match = text.match(
    /\b(tablets?|tabs?|capsules?|caps?|syrup|suspension|cream|ointment|gel|drops|inhaler|injection|powder|solution|lozenges?|chewables?|sachets?)\b/i
  );
  if (!match) return undefined;
  const raw = match[1].toLowerCase();
  if (raw === 'tab' || raw === 'tabs' || raw === 'tablet' || raw === 'tablets') {
    return 'Tablet';
  }
  if (raw === 'cap' || raw === 'caps' || raw === 'capsule' || raw === 'capsules') {
    return 'Capsule';
  }
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function toDrugTitleCase(value: string): string {
  const trimmed = value.replace(/\s+/g, ' ').trim();
  if (!trimmed) return '';
  if (trimmed === trimmed.toUpperCase() || trimmed === trimmed.toLowerCase()) {
    return trimmed
      .toLowerCase()
      .replace(/(^|[\s;/+\-(])([a-z])/g, (_m, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`);
  }
  return trimmed;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findMatchingGenericsInText(
  text: string,
  knownGenerics: string[] = []
): string | null {
  const candidates = Array.from(
    new Set([...BUILTIN_COMMON_GENERICS, ...knownGenerics])
  )
    .map((g) => g.trim())
    .filter((g) => g.length >= 4 && !/[()\[\]]/.test(g) && !/[;,]/.test(g));

  // Prefer longest exact generic name match in the text
  const sorted = candidates.sort((a, b) => b.length - a.length);
  const found: Array<{ name: string; index: number }> = [];

  for (const cand of sorted) {
    const pattern = new RegExp(`\\b${escapeRegExp(cand)}\\b`, 'i');
    const match = pattern.exec(text);
    if (!match) continue;

    // Avoid sub-matches inside an already-matched longer name (e.g. "Amlodipine" inside "Levamlodipine" at overlapping span)
    const start = match.index;
    const end = start + match[0].length;
    const overlaps = found.some((f) => start >= f.index && end <= f.index + f.name.length);
    if (!overlaps) {
      found.push({ name: toDrugTitleCase(cand), index: start });
    }
  }

  if (found.length === 0) return null;
  found.sort((a, b) => a.index - b.index);
  const uniqueNames = Array.from(new Set(found.map((f) => f.name)));
  return uniqueNames.slice(0, 3).join('; ');
}

function extractParentheticalGeneric(
  title: string,
  knownGenerics: string[] = []
): string | null {
  const matches = [...title.matchAll(/\(([^()]{3,80})\)/g)];
  for (const m of matches) {
    const inner = (m[1] ?? '').trim();
    if (!inner) continue;
    if (/^\d|below|above|month|year|pack|blister|tab|cap|ml|mg/i.test(inner)) {
      continue;
    }
    const lowerTokens = inner.toLowerCase().split(/\s+/);
    if (lowerTokens.every((t) => MANUFACTURER_WORDS.has(t))) {
      continue;
    }

    // Normalize common typo/separator patterns like "Ampillin + Cloxacllin" or "Amlodipine"
    const knownMatch = findMatchingGenericsInText(inner, knownGenerics);
    if (knownMatch) return knownMatch;

    const cleaned = inner
      .replace(/\s*\+\s*/g, '; ')
      .replace(/\s*\/\s*/g, '; ')
      .replace(/\bampillin\b/gi, 'Ampicillin')
      .replace(/\bcloxacllin\b/gi, 'Cloxacillin')
      .trim();

    if (/^[A-Za-z][A-Za-z\s;-]{2,60}$/.test(cleaned)) {
      return cleaned
        .split(';')
        .map((p) => toDrugTitleCase(p))
        .filter(Boolean)
        .join('; ');
    }
  }
  return null;
}

export function cleanResidualProductTitle(title: string): string {
  let cleaned = title
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\bx\s*\d+\b.*$/i, ' ')
    .replace(/\b\d+(?:\.\d+)?\s*(?:mg|mcg|ug|g|ml|iu|%)(?:\s*\/\s*\d+(?:\.\d+)?\s*(?:mg|mcg|ug|g|ml|iu|%))?\b/gi, ' ')
    .replace(/\b\d+\s*(?:tablets?|tabs?|capsules?|caps?|caplets?|ml|sachets?|lozenges?)\b/gi, ' ')
    .replace(/\b(?:tablets?|tabs?|capsules?|caps?|caplets?|eye\s+drops?|ear\s+drops?|drops?|syrup|suspension|cream|ointment|gel|solution|injection|infusion|powder|sachets?|lozenges?|blister)\b/gi, ' ')
    .replace(/\b\d+(?:\.\d+)?\b/g, ' ');

  const words = cleaned
    .split(/\s+/)
    .map((w) => w.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9-]+$/g, ''))
    .filter((w) => w.length > 0 && !MANUFACTURER_WORDS.has(w.toLowerCase()));

  return words.join(' ').replace(/\s+/g, ' ').trim();
}

export function inferPharmacyProductDetails(
  product: {
    title: string;
    bodyText: string;
    productType?: string;
    tags?: string[];
    vendor?: string;
  },
  knownGenerics: string[] = []
): {
  genericName: string;
  activeIngredient: string;
  strength?: string;
  dosageForm?: string;
} {
  const title = product.title.trim();
  const body = product.bodyText.trim();
  const type = (product.productType ?? '').trim();
  const tagsLower = (product.tags ?? []).map((t) => t.toLowerCase());
  const titleAndTags = `${title} ${type} ${tagsLower.join(' ')}`;
  const combined = `${titleAndTags} ${body}`;
  const lowerTitleAndTags = titleAndTags.toLowerCase();

  const strength = extractStrength(title) ?? extractStrength(body);
  const dosageForm = extractDosageForm(title) ?? extractDosageForm(type);

  // 1. Parenthetical generic inside product title, e.g. "Norvasc (Amlodipine) 10mg", "Tavanic (Levofloxacin) 500mg"
  const parenGeneric = extractParentheticalGeneric(title, knownGenerics);
  if (parenGeneric) {
    return {
      genericName: parenGeneric,
      activeIngredient: parenGeneric,
      strength,
      dosageForm,
    };
  }

  // 2. Direct generic/active ingredient match inside the product title, e.g. "Teva Amlodipine 10mg x28" -> "Amlodipine"
  const titleGenericMatch = findMatchingGenericsInText(title, knownGenerics);
  if (titleGenericMatch) {
    return {
      genericName: titleGenericMatch,
      activeIngredient: titleGenericMatch,
      strength,
      dosageForm,
    };
  }

  // 3. Explicit active ingredient phrase inside description
  const comboMatch = body.match(
    /(?:contains(?:\s+a\s+combination\s+of)?|active\s+ingredients?(?:\s+are|\s+is)?[:\s]+)([A-Za-z][A-Za-z0-9,\s-]{2,90}?)(?:\.|;|\bIt\s+is\b|\bwhich\b|\bused\s+(?:to|for)\b)/i
  );
  if (comboMatch?.[1]) {
    const cleaned = comboMatch[1]
      .replace(/\band\b/gi, '; ')
      .replace(/\s*,\s*/g, '; ')
      .replace(/\s*;\s*/g, '; ')
      .replace(/\b(?:tablet|capsule|suspension|syrup|is an?)\b.*$/i, '')
      .trim()
      .replace(/^[:;\s]+|[:;\s]+$/g, '');
    if (cleaned.length >= 3 && cleaned.length <= 120 && !/^a\s+combination/i.test(cleaned)) {
      const matchedFromCombo = findMatchingGenericsInText(cleaned, knownGenerics);
      if (matchedFromCombo) {
        return {
          genericName: matchedFromCombo,
          activeIngredient: matchedFromCombo,
          strength,
          dosageForm,
        };
      }
      const titleCase = cleaned
        .split(';')
        .map((part) => toDrugTitleCase(part))
        .filter(Boolean)
        .join('; ');
      if (titleCase) {
        return {
          genericName: titleCase,
          activeIngredient: titleCase,
          strength,
          dosageForm,
        };
      }
    }
  }

  // 4. Supplement / Multivitamin / Herbal classification (strictly from title, productType, and tags to prevent body prose false positives)
  const isSupplement =
    /vitamin|multivitamin|supplement|omega|mineral|probiotic|nutraceutical|tonic|antioxidant|wellman|wellwoman|pregnacare|osteocare|feroglobin|immunace|menopace|reload/i.test(
      lowerTitleAndTags
    );

  if (isSupplement) {
    const foundActives: string[] = [];
    const seenActives = new Set<string>();
    for (const active of KNOWN_SUPPLEMENT_ACTIVES) {
      const escaped = escapeRegExp(active);
      if (new RegExp(`\\b${escaped}\\b`, 'i').test(combined)) {
        const key = active.toLowerCase().replace(/[\s-]+/g, '');
        if (!seenActives.has(key)) {
          seenActives.add(key);
          foundActives.push(active);
        }
      }
      if (foundActives.length >= 8) break;
    }

    let genericLabel = 'Multivitamin & Mineral Supplement';
    if (/\b(prenatal|pregnacare|conception|pregnancy|maternity)\b/i.test(lowerTitleAndTags)) {
      genericLabel = 'Prenatal Multivitamin & Mineral Supplement';
    } else if (/\b(infant|baby|kids?|children|pediatric|wellbaby|wellkid)\b/i.test(lowerTitleAndTags)) {
      genericLabel = 'Pediatric Multivitamin Supplement';
    } else if (/(?:^|[\s(])70\+(?=[\s)]|$)/.test(lowerTitleAndTags) && /\b(men|men's|mens|wellman)\b/i.test(lowerTitleAndTags)) {
      genericLabel = 'Multivitamin & Mineral Supplement (Men 70+)';
    } else if (/(?:^|[\s(])50\+(?=[\s)]|$)/.test(lowerTitleAndTags) && /\b(men|men's|mens|wellman)\b/i.test(lowerTitleAndTags)) {
      genericLabel = 'Multivitamin & Mineral Supplement (Men 50+)';
    } else if (/(?:^|[\s(])(?:50|70)\+(?=[\s)]|$)/.test(lowerTitleAndTags) && /\b(women|women's|womens|wellwoman|menopace)\b/i.test(lowerTitleAndTags)) {
      genericLabel = 'Multivitamin & Mineral Supplement (Women 50+)';
    } else if (/\b(men|men's|mens|wellman)\b/i.test(lowerTitleAndTags)) {
      genericLabel = 'Multivitamin & Mineral Supplement (Men)';
    } else if (/\b(women|women's|womens|wellwoman|menopace)\b/i.test(lowerTitleAndTags)) {
      genericLabel = 'Multivitamin & Mineral Supplement (Women)';
    } else if (/\b(feroglobin|iron)\b/i.test(lowerTitleAndTags) && !/multivitamin/i.test(lowerTitleAndTags)) {
      genericLabel = 'Iron & Vitamin B Complex Supplement';
    } else if (/\b(osteocare|calcium)\b/i.test(lowerTitleAndTags) && !/multivitamin/i.test(lowerTitleAndTags)) {
      genericLabel = 'Calcium, Magnesium, Zinc & Vitamin D Supplement';
    } else if (/\bomega\b/i.test(lowerTitleAndTags) && !/multivitamin/i.test(lowerTitleAndTags)) {
      genericLabel = 'Omega-3 Fatty Acids Supplement';
    } else if (/\bvitamin\s*c\b|\bascorbic\b/i.test(lowerTitleAndTags) && !/multivitamin/i.test(lowerTitleAndTags)) {
      genericLabel = 'Ascorbic Acid (Vitamin C)';
    }

    const activeIngredient =
      foundActives.length > 0
        ? `Multivitamins; Minerals; ${foundActives.join('; ')}`
        : genericLabel;

    return {
      genericName: genericLabel,
      activeIngredient,
      strength,
      dosageForm,
    };
  }

  // 5. Final fallback: strip manufacturer, strength, dosage form, pack size, and NEVER include product category
  const bodyGenericMatch = findMatchingGenericsInText(body, knownGenerics);
  if (bodyGenericMatch && !bodyGenericMatch.includes(';')) {
    return {
      genericName: bodyGenericMatch,
      activeIngredient: bodyGenericMatch,
      strength,
      dosageForm,
    };
  }

  const strippedTitle = cleanResidualProductTitle(title) || title;
  return {
    genericName: strippedTitle,
    activeIngredient: strippedTitle,
    strength,
    dosageForm,
  };
}

async function fetchNafdacBrands(query: string, limit: number): Promise<OnlineBrandMatch[]> {
  try {
    const url = `https://greenbook.nafdac.gov.ng/?draw=1&start=0&length=${Math.min(limit * 3, 25)}&search%5Bvalue%5D=${encodeURIComponent(query)}`;
    const res = await fetch(url, {
      headers: {
        'X-Requested-With': 'XMLHttpRequest',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return [];

    const json = (await res.json()) as NafdacResponse;
    const rows = Array.isArray(json.data) ? json.data : [];
    const results: OnlineBrandMatch[] = [];
    const seen = new Set<string>();

    for (const row of rows) {
      const category = (row.category_name ?? row.product_category?.name ?? '')
        .trim()
        .toLowerCase();
      if (category && NAFDAC_EXCLUDED_CATEGORIES.has(category)) {
        continue;
      }

      const brandName = (row.product_name ?? '')
        .replace(/[#*]/g, '')
        .replace(/\s*\([^)]*incomplete[^)]*\)/gi, '')
        .trim();
      const ingredient = (
        row.ingredient?.ingredient_name ??
        row.ingredient_name ??
        ''
      ).trim();

      if (!brandName || !ingredient) continue;

      const dedupeKey = `${brandName.toLowerCase()}::${ingredient.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      results.push({
        brandName,
        genericName: extractCleanGenericFromNafdacIngredient(ingredient),
        activeIngredient: ingredient.replace(/\s+/g, ' ').trim(),
        strength: row.strength?.trim() || extractStrength(brandName) || undefined,
        dosageForm:
          (row.form?.name ?? row.form_name)?.trim() ||
          extractDosageForm(brandName) ||
          undefined,
        nafdacRegNo: row.NAFDAC?.trim() || undefined,
        source: 'nafdac_greenbook',
      });

      if (results.length >= limit) break;
    }

    return results;
  } catch {
    return [];
  }
}

async function fetchShopifyPharmacyBrands(params: {
  baseUrl: string;
  source: 'healthplus_ng' | 'supermart_ng' | 'vitabiotics';
  query: string;
  limit: number;
  knownGenerics?: string[];
  requirePharmacyHint?: boolean;
}): Promise<OnlineBrandMatch[]> {
  try {
    const url = `${params.baseUrl}/search/suggest.json?q=${encodeURIComponent(params.query)}&resources[type]=product&resources[limit]=${Math.min(params.limit, 10)}`;
    const res = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0 (compatible; MinaretsPharmacyLookup/1.0)',
      },
      signal: AbortSignal.timeout(3200),
    });
    if (!res.ok) return [];

    const json = (await res.json()) as ShopifySuggestResponse;
    const products = json.resources?.results?.products ?? [];
    const results: OnlineBrandMatch[] = [];

    for (const item of products) {
      const title = decodeHtmlEntities((item.title ?? '').trim());
      if (!title) continue;

      const bodyText = stripHtml(item.body ?? '');
      const type = decodeHtmlEntities((item.type ?? '').trim());
      const tags = Array.isArray(item.tags) ? item.tags : [];
      const vendor = decodeHtmlEntities((item.vendor ?? '').trim());
      const combinedLower = `${title} ${type} ${tags.join(' ')} ${bodyText}`.toLowerCase();

      if (params.requirePharmacyHint) {
        const hasPharmacyHint =
          /\b(vitamin|multivitamin|supplement|tablet|capsule|syrup|drop|medicine|pharmacy|health|omega|mineral|pain|malaria|antibiotic|probiotic|cream|gel)\b/i.test(
            combinedLower
          );
        if (!hasPharmacyHint) continue;
      }

      if (
        /\b(shampoo|conditioner|lipstick|mascara|perfume|cologne|deodorant|body\s+mist|foundation)\b/i.test(
          `${title} ${type}`
        )
      ) {
        continue;
      }

      const inferred = inferPharmacyProductDetails(
        {
          title,
          bodyText,
          productType: type,
          tags,
          vendor,
        },
        params.knownGenerics
      );

      results.push({
        brandName: title,
        genericName: inferred.genericName,
        activeIngredient: inferred.activeIngredient,
        strength: inferred.strength,
        dosageForm: inferred.dosageForm,
        source: params.source,
      });
    }

    return results;
  } catch {
    return [];
  }
}

async function fetchEmcUkBrands(query: string, limit: number): Promise<OnlineBrandMatch[]> {
  try {
    const url = `https://www.medicines.org.uk/emc/search?q=${encodeURIComponent(query)}`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; MinaretsPharmacyLookup/1.0)',
        Accept: 'text/html',
      },
      signal: AbortSignal.timeout(3200),
    });
    if (!res.ok) return [];

    const html = await res.text();
    const titles = [
      ...html.matchAll(
        /class="search-results-product-info-title[^"]*"[^>]*>([\s\S]*?)<\/a>/gi
      ),
    ].map((m) => stripHtml(m[1] ?? ''));
    const subs = [
      ...html.matchAll(
        /class="search-results-product-info-type[^"]*"[^>]*>([\s\S]*?)<\/div>/gi
      ),
    ].map((m) => stripHtml(m[1] ?? ''));

    const results: OnlineBrandMatch[] = [];
    const seen = new Set<string>();

    for (let i = 0; i < titles.length && results.length < limit; i++) {
      const brandName = titles[i];
      const ingredientRaw = subs[i] ?? '';
      if (!brandName || !ingredientRaw) continue;

      const normalizedIngredient = ingredientRaw
        .split(',')
        .map((part) => {
          const p = part.trim();
          return p ? p.charAt(0).toUpperCase() + p.slice(1) : '';
        })
        .filter(Boolean)
        .join('; ');

      const key = `${brandName.toLowerCase()}::${normalizedIngredient.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      results.push({
        brandName,
        genericName: normalizedIngredient,
        activeIngredient: normalizedIngredient,
        strength: extractStrength(brandName),
        dosageForm: extractDosageForm(brandName),
        source: 'emc_uk',
      });
    }

    return results;
  } catch {
    return [];
  }
}

async function fetchNihDsldBrands(query: string, limit: number): Promise<OnlineBrandMatch[]> {
  try {
    const url = `https://api.ods.od.nih.gov/dsld/v9/search-filter?q=${encodeURIComponent(query)}&size=${Math.min(limit, 8)}`;
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return [];

    const json = (await res.json()) as NihDsldResponse;
    const hits = Array.isArray(json.hits) ? json.hits : [];
    const anchorTokens = getAnchorTokens(query);
    const results: OnlineBrandMatch[] = [];
    const seen = new Set<string>();

    for (const hit of hits) {
      const src = hit._source;
      if (!src) continue;
      const fullName = (src.fullName ?? '').trim();
      const brandMaker = (src.brandName ?? '').trim();
      if (!fullName) continue;

      const labelLower = `${fullName} ${brandMaker}`.toLowerCase();
      const matchesAnchor = anchorTokens.some((tok) => labelLower.includes(tok));
      if (!matchesAnchor) continue;

      const displayName =
        brandMaker && !fullName.toLowerCase().includes(brandMaker.toLowerCase())
          ? `${brandMaker} ${fullName}`
          : fullName;

      const ingredientNames = (src.allIngredients ?? [])
        .map((ing) => ing.name?.trim())
        .filter((n): n is string => Boolean(n))
        .slice(0, 6);

      const genericName =
        ingredientNames.length >= 4 || /multivitamin/i.test(fullName)
          ? 'Multivitamin & Mineral Supplement'
          : ingredientNames.join('; ') || fullName;

      const activeIngredient =
        ingredientNames.join('; ') || genericName;

      const key = `${displayName.toLowerCase()}::${genericName.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      results.push({
        brandName: displayName,
        genericName,
        activeIngredient,
        dosageForm: src.physicalState?.langualCodeDescription?.trim() || undefined,
        source: 'nih_dsld',
      });
    }

    return results;
  } catch {
    return [];
  }
}

async function fetchOpenFdaFallback(query: string, limit: number): Promise<OnlineBrandMatch[]> {
  const safeToken = query.replace(/[^a-zA-Z0-9\s-]/g, '').trim();
  if (safeToken.length < 2) return [];

  try {
    const anchorTokens = getAnchorTokens(safeToken);
    const searchToken = anchorTokens[0] ?? safeToken.split(/\s+/)[0] ?? safeToken;
    const url = `https://api.fda.gov/drug/ndc.json?search=brand_name:${encodeURIComponent(searchToken)}*&limit=${Math.min(limit, 8)}`;
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return [];

    const json = (await res.json()) as OpenFdaResponse;
    const rows = Array.isArray(json.results) ? json.results : [];
    const results: OnlineBrandMatch[] = [];
    const seen = new Set<string>();

    for (const row of rows) {
      const brandName = (row.brand_name ?? '').trim();
      const genericName = (row.generic_name ?? '').trim();
      const activeIngredient =
        row.active_ingredients
          ?.map((i) => i.name?.trim())
          .filter(Boolean)
          .join('; ') || genericName;

      if (!brandName || !genericName) continue;

      const dedupeKey = `${brandName.toLowerCase()}::${genericName.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      results.push({
        brandName,
        genericName,
        activeIngredient,
        dosageForm: row.dosage_form?.trim() || undefined,
        source: 'openfda',
      });
    }

    return results;
  } catch {
    return [];
  }
}

async function fetchGeminiWebFallback(
  query: string,
  limit: number
): Promise<OnlineBrandMatch[]> {
  const ai = getGeminiClient();
  if (!ai) return [];

  try {
    const response = await Promise.race([
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Search the web for commercial pharmacy products, medicines, or supplements matching "${query}". Return up to ${Math.min(limit, 5)} real matching brand names along with ONLY their clean generic drug name (or supplement category if multivitamin) and active ingredient(s) — NEVER include brand names, manufacturer names (like Teva, Pfizer, GSK), strengths, dosage forms, or therapeutic categories inside genericName or activeIngredient.`,
        config: {
          tools: [{ googleSearch: {} }],
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                brandName: { type: Type.STRING },
                genericName: { type: Type.STRING },
                activeIngredient: { type: Type.STRING },
                strength: { type: Type.STRING },
                dosageForm: { type: Type.STRING },
              },
              required: ['brandName', 'genericName', 'activeIngredient'],
            },
          },
        },
      }),
      new Promise<never>((_resolve, reject) =>
        setTimeout(() => reject(new Error('Gemini search timeout')), 3500)
      ),
    ]);

    const parsed = JSON.parse((response.text ?? '[]').trim()) as Array<{
      brandName?: string;
      genericName?: string;
      activeIngredient?: string;
      strength?: string;
      dosageForm?: string;
    }>;

    if (!Array.isArray(parsed)) return [];

    return parsed
      .filter((item) => item.brandName?.trim() && item.genericName?.trim())
      .map((item) => ({
        brandName: item.brandName!.trim(),
        genericName: toDrugTitleCase(cleanResidualProductTitle(item.genericName!) || item.genericName!.trim()),
        activeIngredient: toDrugTitleCase(
          cleanResidualProductTitle(item.activeIngredient || item.genericName!) ||
            (item.activeIngredient || item.genericName)!.trim()
        ),
        strength: item.strength?.trim() || undefined,
        dosageForm: item.dosageForm?.trim() || undefined,
        source: 'web_search' as const,
      }));
  } catch {
    return [];
  }
}

function scoreMatch(item: OnlineBrandMatch, query: string): number {
  const qLower = query.toLowerCase().trim();
  const brandLower = item.brandName.toLowerCase();
  const genericLower = item.genericName.toLowerCase();
  const qTokens = tokenize(query);
  const anchors = getAnchorTokens(query);

  let score = 0;
  if (brandLower === qLower) score += 140;
  else if (brandLower.startsWith(qLower)) score += 100;
  else if (brandLower.includes(qLower)) score += 70;

  let matchedAnchors = 0;
  let missedNonMfgAnchors = 0;
  for (const tok of anchors) {
    if (brandLower.includes(tok) || genericLower.includes(tok)) {
      matchedAnchors++;
      score += 32;
    } else if (!MANUFACTURER_WORDS.has(tok)) {
      missedNonMfgAnchors++;
    }
  }
  if (anchors.length > 0 && matchedAnchors === 0) {
    score -= 60;
  }
  if (missedNonMfgAnchors > 0) {
    score -= missedNonMfgAnchors * 55;
  }

  for (const tok of qTokens) {
    if (brandLower.includes(tok)) {
      score += 8;
    }
  }

  const wantsMen = /\bmen(?:'?s)?\b/i.test(qLower) && !/\bwomen(?:'?s)?\b/i.test(qLower);
  const wantsWomen = /\bwomen(?:'?s)?\b/i.test(qLower) && !/\bmen(?:'?s)?\b/i.test(qLower);
  if (wantsMen && /\bwomen(?:'?s)?\b/i.test(brandLower)) {
    score -= 35;
  }
  if (wantsWomen && /\bmen(?:'?s)?\b/i.test(brandLower)) {
    score -= 35;
  }
  if (/(?:^|[\s(])50\+(?=[\s)]|$)/.test(qLower) && /(?:^|[\s(])50\+(?=[\s)]|$)/.test(brandLower)) {
    score += 24;
  }
  if (/(?:^|[\s(])70\+(?=[\s)]|$)/.test(qLower) && /(?:^|[\s(])70\+(?=[\s)]|$)/.test(brandLower)) {
    score += 24;
  }

  // Slight preference for regulatory/clinical registries when relevance ties
  switch (item.source) {
    case 'nafdac_greenbook':
      score += 14;
      break;
    case 'emc_uk':
      score += 12;
      break;
    case 'healthplus_ng':
      score += 10;
      break;
    case 'vitabiotics':
      score += 9;
      break;
    case 'supermart_ng':
      score += 7;
      break;
    case 'nih_dsld':
      score += 6;
      break;
    case 'openfda':
      score += 5;
      break;
    case 'web_search':
      score += 4;
      break;
  }

  return score;
}

const nafdacListCache = new Map<
  string,
  { expiresAt: number; results: OnlineBrandMatch[] }
>();

export async function searchNafdacGreenbookBrands(
  query: string,
  limit = 12
): Promise<OnlineBrandMatch[]> {
  const trimmed = query.replace(/\s+/g, ' ').trim();
  if (trimmed.length < 2) return [];

  const cacheKey = `${trimmed.toLowerCase()}::${limit}`;
  const cached = nafdacListCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.results;
  }

  const variants = buildNafdacQueryVariants(trimmed);
  const rawCombined: OnlineBrandMatch[] = [];

  for (const variant of variants) {
    const batch = await fetchNafdacBrands(variant, Math.min(Math.max(limit * 2, 10), 20));
    rawCombined.push(...batch);
    if (batch.length >= Math.min(limit, 5)) {
      break;
    }
  }

  const scored = rawCombined
    .map((item) => {
      const strictScore = scoreNafdacGreenbookBrandCandidate(item, trimmed);
      const generalScore = scoreMatch(item, trimmed);
      return {
        item,
        score: Math.max(strictScore, generalScore),
        generalScore,
      };
    })
    .filter((entry) => entry.generalScore > 0 || entry.score >= 45)
    .sort((a, b) => b.score - a.score);

  const deduped: OnlineBrandMatch[] = [];
  const seenBrands = new Set<string>();
  for (const { item } of scored) {
    const brandKey = item.brandName.toLowerCase().replace(/\s+/g, ' ').trim();
    if (seenBrands.has(brandKey)) continue;
    seenBrands.add(brandKey);
    deduped.push(item);
    if (deduped.length >= limit) break;
  }

  if (nafdacListCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = nafdacListCache.keys().next().value;
    if (oldestKey) nafdacListCache.delete(oldestKey);
  }
  nafdacListCache.set(cacheKey, {
    expiresAt: Date.now() + CACHE_TTL_MS,
    results: deduped,
  });

  return deduped;
}

export async function searchOnlineBrands(
  query: string,
  limit = 12,
  knownGenerics: string[] = [],
  options?: { skipNafdac?: boolean }
): Promise<OnlineBrandMatch[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const skipNafdac = Boolean(options?.skipNafdac);
  const cacheKey = `${trimmed.toLowerCase()}::${limit}::${knownGenerics.length}::${
    skipNafdac ? 'no-nafdac' : 'with-nafdac'
  }`;
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.results;
  }

  const perSourceLimit = Math.min(Math.max(limit, 6), 10);

  const lookups: Promise<OnlineBrandMatch[]>[] = [
    fetchShopifyPharmacyBrands({
      baseUrl: 'https://healthplusnigeria.com',
      source: 'healthplus_ng',
      query: trimmed,
      limit: perSourceLimit,
      knownGenerics,
    }),
    fetchShopifyPharmacyBrands({
      baseUrl: 'https://www.vitabiotics.com',
      source: 'vitabiotics',
      query: trimmed,
      limit: 6,
      knownGenerics,
    }),
    fetchShopifyPharmacyBrands({
      baseUrl: 'https://www.supermart.ng',
      source: 'supermart_ng',
      query: trimmed,
      limit: 6,
      knownGenerics,
      requirePharmacyHint: true,
    }),
    fetchEmcUkBrands(trimmed, 6),
    fetchNihDsldBrands(trimmed, 6),
    fetchOpenFdaFallback(trimmed, 6),
  ];

  if (!skipNafdac) {
    lookups.unshift(fetchNafdacBrands(trimmed, perSourceLimit));
  }

  const settled = await Promise.allSettled(lookups);

  const rawCombined: OnlineBrandMatch[] = [];
  for (const outcome of settled) {
    if (outcome.status === 'fulfilled' && outcome.value.length > 0) {
      rawCombined.push(...outcome.value);
    }
  }

  if (rawCombined.length < 2) {
    const geminiFallback = await fetchGeminiWebFallback(trimmed, 5);
    rawCombined.push(...geminiFallback);
  }

  const scored = rawCombined
    .map((item) => ({ item, score: scoreMatch(item, trimmed) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);

  const deduped: OnlineBrandMatch[] = [];
  const seenBrands = new Set<string>();

  for (const { item } of scored) {
    const brandKey = item.brandName.toLowerCase().replace(/\s+/g, ' ').trim();
    if (seenBrands.has(brandKey)) continue;
    seenBrands.add(brandKey);
    deduped.push(item);
    if (deduped.length >= limit) break;
  }

  if (searchCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = searchCache.keys().next().value;
    if (oldestKey) searchCache.delete(oldestKey);
  }
  searchCache.set(cacheKey, {
    expiresAt: Date.now() + CACHE_TTL_MS,
    results: deduped,
  });

  return deduped;
}

const NAFDAC_DOSAGE_OR_PACK_RE =
  /\b(?:\d+(?:\.\d+)?\s*(?:mg|mcg|ug|g|ml|iu|%)(?:\s*\/\s*\d+(?:\.\d+)?\s*(?:mg|mcg|ug|g|ml|iu|%))?|x\s*\d+|\d+s|\d+\s*(?:tablets?|tabs?|capsules?|caps?|caplets?|lozenges?|sachets?|ml)|tablets?|tabs?|tab|capsules?|caps?|cap|caplets?|caplet|soflets?|syrup|suspension|susp|eye\s+drops?|ear\s+drops?|drops?|gel|cream|ointment|injection|inj|infusion|powder|for\s+oral|oral|dispersible|solution|lozenges?|sachets?|pack|bottle|blisters?)\b/gi;

const NAFDAC_MODIFIER_SUFFIX_RE =
  /(?:\s+|-)(?:ds|es|xr|sr|cr|er|mr|md|dt|forte|plus|extra|max|junior|paed|pediatric|adult|50\+|70\+)\b/gi;

const NAFDAC_VARIANT_MARKERS = ['extra', 'plus', 'forte', 'cold', 'flu', 'tn', 'ds', 'es'];

export function extractCleanGenericFromNafdacIngredient(ingredient: string): string {
  const parts = ingredient
    .split(';')
    .map((part) => {
      const trimmed = part.replace(/\s+/g, ' ').trim();
      if (!trimmed) return '';
      const withoutParens = trimmed.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
      const chosen = withoutParens.length >= 3 ? withoutParens : trimmed;
      return toDrugTitleCase(chosen);
    })
    .filter(Boolean);

  return Array.from(new Set(parts)).join('; ') || toDrugTitleCase(ingredient);
}

export function buildNafdacQueryVariants(uploadedName: string): string[] {
  const cleanInput = uploadedName
    .replace(/[#*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleanInput) return [];

  const withoutStrengthAndForm = cleanInput
    .replace(/\b\d+(?:\.\d+)?\s*\/\s*\d+(?:\.\d+)?\b/g, ' ')
    .replace(NAFDAC_DOSAGE_OR_PACK_RE, ' ')
    .replace(/\b\d+(?:\.\d+)?\b/g, ' ')
    .replace(/[-–,/]+$/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const baseBrandStem = (withoutStrengthAndForm || cleanInput)
    .replace(NAFDAC_MODIFIER_SUFFIX_RE, ' ')
    .replace(/[-–,/]+$/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const variants: string[] = [];
  const seen = new Set<string>();
  for (const cand of [cleanInput, withoutStrengthAndForm, baseBrandStem]) {
    const trimmed = cand.trim();
    const key = trimmed.toLowerCase();
    if (trimmed.length >= 2 && !seen.has(key)) {
      seen.add(key);
      variants.push(trimmed);
    }
  }
  return variants;
}

export function scoreNafdacGreenbookBrandCandidate(
  candidate: {
    brandName: string;
    genericName?: string;
    activeIngredient?: string;
    strength?: string | null;
    dosageForm?: string | null;
  },
  uploadedName: string
): number {
  const cleanInput = uploadedName.replace(/\s+/g, ' ').trim();
  const qLower = cleanInput.toLowerCase();
  const brandLower = candidate.brandName.replace(/[#*_]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!brandLower) return -100;

  const variants = buildNafdacQueryVariants(cleanInput);
  const stemInput = variants[1] ?? variants[0] ?? cleanInput;
  const stemTokens = tokenize(stemInput).filter((t) => t.length >= 2 && !/^\d+$/.test(t));
  const coreTokens = stemTokens.filter((t) => !STOP_WORDS.has(t));
  const anchorList = coreTokens.length > 0 ? coreTokens : stemTokens;

  if (anchorList.length === 0) return -100;

  const primaryToken = anchorList[0];
  const primaryIsMfg = MANUFACTURER_WORDS.has(primaryToken);

  // If primary brand word is not a manufacturer, it MUST match at a word boundary in candidate brand
  if (!primaryIsMfg) {
    const wordBoundary = new RegExp(`(?:^|[\\s\\-/()])${escapeRegExp(primaryToken)}`, 'i');
    if (!wordBoundary.test(brandLower)) {
      return -100;
    }
  } else {
    // Manufacturer came first (e.g. "Emzor Paracetamol"): require at least one non-mfg word match
    const nonMfgTokens = anchorList.filter((t) => !MANUFACTURER_WORDS.has(t) && t.length >= 3);
    const hasMatch = nonMfgTokens.some((tok) =>
      new RegExp(`(?:^|[\\s\\-/()])${escapeRegExp(tok)}`, 'i').test(brandLower)
    );
    if (!hasMatch) {
      return -100;
    }
  }

  let score = 0;
  if (brandLower === qLower) score += 160;
  else if (brandLower.startsWith(qLower)) score += 110;
  else if (brandLower.startsWith(stemInput.toLowerCase())) score += 85;

  let matchedCount = 0;
  for (const tok of anchorList) {
    const re = new RegExp(`(?:^|[\\s\\-/()])${escapeRegExp(tok)}`, 'i');
    if (re.test(brandLower)) {
      matchedCount++;
      score += 35;
    }
  }
  if (matchedCount === 0) return -100;

  const uploadedStrength = extractStrength(cleanInput)?.toLowerCase();
  if (uploadedStrength) {
    const candStrengthNorm = (candidate.strength ?? '').replace(/\s+/g, '').toLowerCase();
    const candBrandNorm = brandLower.replace(/\s+/g, '');
    if (
      (candStrengthNorm && candStrengthNorm.includes(uploadedStrength)) ||
      candBrandNorm.includes(uploadedStrength)
    ) {
      score += 45;
    }
  }

  const uploadedForm = extractDosageForm(cleanInput)?.toLowerCase();
  if (uploadedForm) {
    const candForm = (candidate.dosageForm ?? '').toLowerCase();
    if (candForm.includes(uploadedForm) || brandLower.includes(uploadedForm)) {
      score += 25;
    }
  }

  // Penalize unrequested modifier variants (e.g. "Panadol Extra" or "Ciprotab-TN" when user uploaded "Panadol" or "Ciprotab")
  for (const marker of NAFDAC_VARIANT_MARKERS) {
    const markerRe = new RegExp(`(?:^|[\\s\\-/])${marker}(?:$|[\\s\\-/])`, 'i');
    if (markerRe.test(brandLower) && !markerRe.test(qLower)) {
      score -= 30;
    }
  }

  return score;
}

const nafdacDirectCache = new Map<
  string,
  { expiresAt: number; match: OnlineBrandMatch | null }
>();

export async function searchNafdacGreenbookForBrand(
  uploadedName: string
): Promise<OnlineBrandMatch | null> {
  const trimmed = uploadedName.replace(/\s+/g, ' ').trim();
  if (trimmed.length < 2) return null;

  const cacheKey = trimmed.toLowerCase();
  const cached = nafdacDirectCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.match;
  }

  const variants = buildNafdacQueryVariants(trimmed);
  let best: { item: OnlineBrandMatch; score: number } | null = null;

  for (const variant of variants) {
    const candidates = await fetchNafdacBrands(variant, 10);
    for (const cand of candidates) {
      const score = scoreNafdacGreenbookBrandCandidate(cand, trimmed);
      if (score >= 45 && (!best || score > best.score)) {
        best = { item: cand, score };
      }
    }
    if (best && best.score >= 85) {
      break;
    }
  }

  const resolved: OnlineBrandMatch | null = best
    ? {
        ...best.item,
        genericName: extractCleanGenericFromNafdacIngredient(best.item.activeIngredient),
        activeIngredient: best.item.activeIngredient.replace(/\s+/g, ' ').trim(),
        strength: best.item.strength || extractStrength(trimmed),
        dosageForm: best.item.dosageForm || extractDosageForm(trimmed),
      }
    : null;

  if (nafdacDirectCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = nafdacDirectCache.keys().next().value;
    if (oldestKey) nafdacDirectCache.delete(oldestKey);
  }
  nafdacDirectCache.set(cacheKey, {
    expiresAt: Date.now() + CACHE_TTL_MS,
    match: resolved,
  });

  return resolved;
}

