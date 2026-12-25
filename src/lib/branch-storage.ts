export interface StoredBranch {
  id: number;
  slug: string;
  name: string;
}

export const BRANCH_STORAGE_KEY = 'minarets_active_branch_v1';
export const STAFF_LABEL_STORAGE_KEY = 'minarets_staff_label_v1';
export const TERMINAL_ID_STORAGE_KEY = 'minarets_terminal_id_v1';

export function getOrCreateTerminalId(
  storage: Storage | null | undefined = typeof window !== 'undefined' ? window.localStorage : null
): string {
  const fallback = 'branch-terminal-shared';
  if (!storage) return fallback;
  try {
    const existing = storage.getItem(TERMINAL_ID_STORAGE_KEY)?.trim();
    if (existing && /^[a-zA-Z0-9_-]{8,80}$/.test(existing)) {
      return existing;
    }
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `term-${crypto.randomUUID()}`
        : `term-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    storage.setItem(TERMINAL_ID_STORAGE_KEY, generated);
    return generated;
  } catch {
    return fallback;
  }
}

export function getSavedBranch(storage: Storage | null | undefined = typeof window !== 'undefined' ? window.localStorage : null): StoredBranch | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(BRANCH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredBranch>;
    if (
      typeof parsed.id === 'number' &&
      Number.isInteger(parsed.id) &&
      parsed.id > 0 &&
      typeof parsed.slug === 'string' &&
      parsed.slug.length > 0 &&
      typeof parsed.name === 'string' &&
      parsed.name.length > 0
    ) {
      return { id: parsed.id, slug: parsed.slug, name: parsed.name };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveBranch(
  branch: StoredBranch,
  storage: Storage | null | undefined = typeof window !== 'undefined' ? window.localStorage : null
): void {
  if (!storage) return;
  storage.setItem(
    BRANCH_STORAGE_KEY,
    JSON.stringify({ id: branch.id, slug: branch.slug, name: branch.name })
  );
}

export function clearSavedBranch(
  storage: Storage | null | undefined = typeof window !== 'undefined' ? window.localStorage : null
): void {
  if (!storage) return;
  storage.removeItem(BRANCH_STORAGE_KEY);
}

export function getSavedStaffLabel(
  storage: Storage | null | undefined = typeof window !== 'undefined' ? window.localStorage : null
): string {
  if (!storage) return '';
  try {
    return storage.getItem(STAFF_LABEL_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveStaffLabel(
  label: string,
  storage: Storage | null | undefined = typeof window !== 'undefined' ? window.localStorage : null
): void {
  if (!storage) return;
  const trimmed = label.trim();
  if (trimmed) {
    storage.setItem(STAFF_LABEL_STORAGE_KEY, trimmed);
  } else {
    storage.removeItem(STAFF_LABEL_STORAGE_KEY);
  }
}
