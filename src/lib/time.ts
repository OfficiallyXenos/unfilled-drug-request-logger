export const LAGOS_TIME_ZONE = 'Africa/Lagos';

const lagosDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: LAGOS_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const lagosTimeFormatter = new Intl.DateTimeFormat('en-NG', {
  timeZone: LAGOS_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const lagosDateTimeFormatter = new Intl.DateTimeFormat('en-NG', {
  timeZone: LAGOS_TIME_ZONE,
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const lagosDisplayDateFormatter = new Intl.DateTimeFormat('en-NG', {
  timeZone: LAGOS_TIME_ZONE,
  year: 'numeric',
  month: 'short',
  day: 'numeric',
});

const lagosMonthLabelFormatter = new Intl.DateTimeFormat('en-NG', {
  timeZone: LAGOS_TIME_ZONE,
  year: 'numeric',
  month: 'long',
});

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

export function getLagosDateString(value: Date | string = new Date()): string {
  const date = toDate(value);
  if (Number.isNaN(date.getTime())) {
    return lagosDateFormatter.format(new Date());
  }
  return lagosDateFormatter.format(date);
}

export function getLagosMonthString(value: Date | string = new Date()): string {
  return getLagosDateString(value).slice(0, 7);
}

export function getLagosDayBounds(dateStr: string): {
  dateStr: string;
  fromDate: Date;
  toDate: Date;
} {
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(dateStr)
    ? dateStr
    : getLagosDateString();
  return {
    dateStr: safeDate,
    fromDate: new Date(`${safeDate}T00:00:00.000+01:00`),
    toDate: new Date(`${safeDate}T23:59:59.999+01:00`),
  };
}

export function getLagosMonthBounds(monthStr?: string): {
  month: string;
  label: string;
  fromStr: string;
  toStr: string;
  fromDate: Date;
  toDate: Date;
} {
  const fallbackMonth = getLagosMonthString();
  const safeMonth =
    monthStr && /^\d{4}-\d{2}$/.test(monthStr.trim())
      ? monthStr.trim()
      : fallbackMonth;

  const [yearNum, monthNum] = safeMonth.split('-').map(Number);
  const validYear =
    Number.isInteger(yearNum) && yearNum >= 2000 && yearNum <= 2100
      ? yearNum
      : Number(fallbackMonth.slice(0, 4));
  const validMonth =
    Number.isInteger(monthNum) && monthNum >= 1 && monthNum <= 12
      ? monthNum
      : Number(fallbackMonth.slice(5, 7));

  const paddedMonth = String(validMonth).padStart(2, '0');
  const lastDay = new Date(Date.UTC(validYear, validMonth, 0)).getUTCDate();
  const paddedLastDay = String(lastDay).padStart(2, '0');

  const normalizedMonth = `${validYear}-${paddedMonth}`;
  const fromStr = `${normalizedMonth}-01`;
  const toStr = `${normalizedMonth}-${paddedLastDay}`;
  const fromDate = new Date(`${fromStr}T00:00:00.000+01:00`);
  const toDate = new Date(`${toStr}T23:59:59.999+01:00`);

  return {
    month: normalizedMonth,
    label: lagosMonthLabelFormatter.format(
      new Date(`${normalizedMonth}-15T12:00:00.000+01:00`)
    ),
    fromStr,
    toStr,
    fromDate,
    toDate,
  };
}

export function formatLagosTime(value: Date | string): string {
  const date = toDate(value);
  if (Number.isNaN(date.getTime())) return '—';
  return lagosTimeFormatter.format(date);
}

export function formatLagosDate(value: Date | string): string {
  const date = toDate(value);
  if (Number.isNaN(date.getTime())) return '—';
  return lagosDisplayDateFormatter.format(date);
}

export function formatLagosDateTime(value: Date | string): string {
  const date = toDate(value);
  if (Number.isNaN(date.getTime())) return '—';
  return lagosDateTimeFormatter.format(date);
}

export const COMMON_DOSAGE_FORMS = [
  'Tablet',
  'Capsule',
  'Syrup',
  'Suspension',
  'Injection',
  'Infusion',
  'Cream',
  'Ointment',
  'Gel',
  'Drops',
  'Inhaler',
  'Lozenge',
  'Suppository',
  'Powder',
  'Solution',
  'Spray',
] as const;

const FORM_PATTERNS: Array<[RegExp, string]> = [
  [/\btablets?\b|\btabs?\b/i, 'Tablet'],
  [/\bcapsules?\b|\bcaps?\b/i, 'Capsule'],
  [/\bsyrup\b/i, 'Syrup'],
  [/\bsuspension\b/i, 'Suspension'],
  [/\binjection\b|\binj\b/i, 'Injection'],
  [/\binfusion\b/i, 'Infusion'],
  [/\bcream\b/i, 'Cream'],
  [/\bointment\b/i, 'Ointment'],
  [/\bgel\b/i, 'Gel'],
  [/\bdrops?\b/i, 'Drops'],
  [/\binhaler\b/i, 'Inhaler'],
  [/\blozenges?\b/i, 'Lozenge'],
  [/\bsuppositor(?:y|ies)\b/i, 'Suppository'],
  [/\bpowder\b/i, 'Powder'],
  [/\bsolution\b/i, 'Solution'],
  [/\bspray\b/i, 'Spray'],
];

const STRENGTH_REGEX =
  /\b(\d+(?:\.\d+)?(?:\s*[\/+\-]\s*\d+(?:\.\d+)?)?\s*(?:mg|mcg|ug|g|iu|ml|%)(?:\s*\/\s*\d*\s*ml)?)\b/i;

export function inferStrengthAndFormFromBrands(brands: string[]): {
  strength: string | null;
  dosageForm: string | null;
} {
  if (!Array.isArray(brands) || brands.length === 0) {
    return { strength: null, dosageForm: null };
  }

  const foundForms = new Set<string>();
  const foundStrengths = new Set<string>();

  for (const raw of brands.slice(0, 12)) {
    for (const [pattern, label] of FORM_PATTERNS) {
      if (pattern.test(raw)) {
        foundForms.add(label);
        break;
      }
    }
    const strengthMatch = raw.match(STRENGTH_REGEX);
    if (strengthMatch?.[1]) {
      foundStrengths.add(strengthMatch[1].replace(/\s+/g, ' ').trim());
    }
  }

  return {
    strength: foundStrengths.size === 1 ? Array.from(foundStrengths)[0] : null,
    dosageForm: foundForms.size === 1 ? Array.from(foundForms)[0] : null,
  };
}
