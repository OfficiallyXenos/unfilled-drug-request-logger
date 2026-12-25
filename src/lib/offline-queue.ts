import type { AppUser, Branch, Drug, RequestReason } from '../types.ts';
import { isOfflineError } from './api.ts';

export const OFFLINE_QUEUE_STORAGE_KEY = 'minarets_offline_queue_v1';
export const OFFLINE_CATALOG_STORAGE_KEY = 'minarets_offline_catalog_v1';
export const CACHED_BRANCHES_STORAGE_KEY = 'minarets_cached_branches_v1';
export const CACHED_PROFILE_STORAGE_KEY = 'minarets_cached_profile_v1';

export interface OfflineInlineDrug {
  genericName: string;
  activeIngredient?: string;
  strength?: string;
  dosageForm?: string;
  brand?: string;
}

export interface QueuedDrugRequest {
  clientRequestId: string;
  branchId: number;
  branchName: string;
  drugId: number;
  genericName: string;
  activeIngredient: string;
  strength?: string | null;
  dosageForm?: string | null;
  inlineDrug?: OfflineInlineDrug | null;
  requestedBrandText: string | null;
  reason: RequestReason;
  alternativeAccepted?: boolean | null;
  quantityRequested?: number | null;
  notes: string | null;
  createdByLabel: string | null;
  queuedAt: string;
  status: 'pending' | 'syncing' | 'failed';
  attempts: number;
  lastError?: string | null;
}

export interface CachedProfileSnapshot {
  uid: string;
  user: AppUser;
  branchPasscodeRequired: boolean;
}

function resolveStorage(storage?: Storage | null): Storage | null {
  if (storage !== undefined) return storage;
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

export function generateClientRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `req-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}

export function getQueuedRequests(storage?: Storage | null): QueuedDrugRequest[] {
  const store = resolveStorage(storage);
  if (!store) return [];
  try {
    const raw = store.getItem(OFFLINE_QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is QueuedDrugRequest =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as QueuedDrugRequest).clientRequestId === 'string' &&
        typeof (item as QueuedDrugRequest).branchId === 'number' &&
        typeof (item as QueuedDrugRequest).reason === 'string'
    );
  } catch {
    return [];
  }
}

function writeQueuedRequests(
  items: QueuedDrugRequest[],
  storage?: Storage | null
): QueuedDrugRequest[] {
  const store = resolveStorage(storage);
  if (!store) return items;
  try {
    store.setItem(OFFLINE_QUEUE_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // ignore storage quota errors gracefully
  }
  return items;
}

export function normalizeStaleQueuedRequests(
  storage?: Storage | null
): QueuedDrugRequest[] {
  const current = getQueuedRequests(storage);
  let changed = false;
  const normalized = current.map((item) => {
    if (item.status === 'syncing') {
      changed = true;
      return { ...item, status: 'pending' as const };
    }
    return item;
  });
  return changed ? writeQueuedRequests(normalized, storage) : current;
}

export function enqueueOfflineRequest(
  entry: Omit<QueuedDrugRequest, 'status' | 'attempts' | 'lastError'>,
  storage?: Storage | null
): QueuedDrugRequest[] {
  const current = getQueuedRequests(storage);
  const exists = current.some(
    (item) => item.clientRequestId === entry.clientRequestId
  );
  if (exists) {
    return current;
  }

  const nextItem: QueuedDrugRequest = {
    ...entry,
    status: 'pending',
    attempts: 0,
    lastError: null,
  };
  return writeQueuedRequests([...current, nextItem], storage);
}

export function removeQueuedRequest(
  clientRequestId: string,
  storage?: Storage | null
): QueuedDrugRequest[] {
  const current = getQueuedRequests(storage);
  const next = current.filter((item) => item.clientRequestId !== clientRequestId);
  return writeQueuedRequests(next, storage);
}

export function updateQueuedRequest(
  clientRequestId: string,
  patch: Partial<Pick<QueuedDrugRequest, 'status' | 'attempts' | 'lastError'>>,
  storage?: Storage | null
): QueuedDrugRequest[] {
  const current = getQueuedRequests(storage);
  const next = current.map((item) =>
    item.clientRequestId === clientRequestId ? { ...item, ...patch } : item
  );
  return writeQueuedRequests(next, storage);
}

export function retryFailedQueuedRequests(
  storage?: Storage | null
): QueuedDrugRequest[] {
  const current = getQueuedRequests(storage);
  const next = current.map((item) =>
    item.status === 'failed'
      ? { ...item, status: 'pending' as const, lastError: null }
      : item
  );
  return writeQueuedRequests(next, storage);
}

export function cacheBranches(branches: Branch[], storage?: Storage | null): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.setItem(CACHED_BRANCHES_STORAGE_KEY, JSON.stringify(branches));
  } catch {
    // ignore storage errors
  }
}

export function getCachedBranches(storage?: Storage | null): Branch[] {
  const store = resolveStorage(storage);
  if (!store) return [];
  try {
    const raw = store.getItem(CACHED_BRANCHES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as Branch[]) : [];
  } catch {
    return [];
  }
}

export function cacheOfflineProfile(
  snapshot: CachedProfileSnapshot,
  storage?: Storage | null
): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.setItem(CACHED_PROFILE_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // ignore storage errors
  }
}

export function getCachedOfflineProfile(
  uid: string,
  storage?: Storage | null
): CachedProfileSnapshot | null {
  const store = resolveStorage(storage);
  if (!store) return null;
  try {
    const raw = store.getItem(CACHED_PROFILE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedProfileSnapshot;
    if (parsed?.uid === uid && parsed.user) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function clearCachedOfflineProfile(storage?: Storage | null): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.removeItem(CACHED_PROFILE_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function cacheCatalogDrugs(drugs: Drug[], storage?: Storage | null): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.setItem(OFFLINE_CATALOG_STORAGE_KEY, JSON.stringify(drugs));
  } catch {
    // ignore quota errors
  }
}

export function getCachedCatalogDrugs(storage?: Storage | null): Drug[] {
  const store = resolveStorage(storage);
  if (!store) return [];
  try {
    const raw = store.getItem(OFFLINE_CATALOG_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as Drug[]) : [];
  } catch {
    return [];
  }
}

export function mergeCatalogDrugIntoCache(
  drug: Drug,
  storage?: Storage | null
): void {
  const current = getCachedCatalogDrugs(storage);
  if (current.length === 0) return;
  const idx = current.findIndex(
    (d) =>
      d.id === drug.id ||
      d.genericName.toLowerCase() === drug.genericName.toLowerCase()
  );
  if (idx >= 0) {
    current[idx] = drug;
  } else {
    current.push(drug);
  }
  cacheCatalogDrugs(current, storage);
}

export function searchOfflineCatalog(
  query: string,
  limit = 12,
  storage?: Storage | null
): Drug[] {
  const trimmed = query.trim().toLowerCase();
  if (trimmed.length < 2) return [];
  const drugs = getCachedCatalogDrugs(storage);
  if (drugs.length === 0) return [];

  const matches: Array<{ drug: Drug; rank: number }> = [];
  for (const drug of drugs) {
    if (!drug.active) continue;
    const gen = drug.genericName.toLowerCase();
    const ing = (drug.activeIngredient || '').toLowerCase();

    let rank = 99;
    if (gen === trimmed) rank = 0;
    else if (ing === trimmed) rank = 1;
    else if (gen.startsWith(trimmed)) rank = 2;
    else if (ing.startsWith(trimmed)) rank = 3;
    else if (gen.includes(trimmed) || ing.includes(trimmed)) {
      rank = 4;
    }

    if (rank < 99) {
      matches.push({ drug, rank });
    }
  }

  matches.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    return a.drug.genericName.localeCompare(b.drug.genericName);
  });

  return matches.slice(0, limit).map((m) => m.drug);
}

export interface SyncQueueResult {
  syncedCount: number;
  failedCount: number;
  abortedOffline: boolean;
  remainingCount: number;
}

let inFlightSyncPromise: Promise<SyncQueueResult> | null = null;

export async function runOfflineSync(params: {
  submitItem: (item: QueuedDrugRequest) => Promise<void>;
  storage?: Storage | null;
  onQueueChange?: (queue: QueuedDrugRequest[]) => void;
}): Promise<SyncQueueResult> {
  if (inFlightSyncPromise) {
    return inFlightSyncPromise;
  }

  inFlightSyncPromise = (async () => {
    const store = resolveStorage(params.storage);
    let queue = normalizeStaleQueuedRequests(store);
    params.onQueueChange?.(queue);

    let syncedCount = 0;
    let failedCount = 0;
    let abortedOffline = false;

    const pendingIds = queue
      .filter((item) => item.status === 'pending')
      .map((item) => item.clientRequestId);

    for (const clientRequestId of pendingIds) {
      const latestQueue = getQueuedRequests(store);
      const item = latestQueue.find((q) => q.clientRequestId === clientRequestId);
      if (!item || item.status !== 'pending') continue;

      queue = updateQueuedRequest(
        clientRequestId,
        { status: 'syncing', attempts: item.attempts + 1, lastError: null },
        store
      );
      params.onQueueChange?.(queue);

      try {
        await params.submitItem(item);
        queue = removeQueuedRequest(clientRequestId, store);
        params.onQueueChange?.(queue);
        syncedCount++;
      } catch (err) {
        if (isOfflineError(err)) {
          queue = updateQueuedRequest(
            clientRequestId,
            {
              status: 'pending',
              lastError: null,
            },
            store
          );
          params.onQueueChange?.(queue);
          abortedOffline = true;
          break;
        }

        const msg =
          err instanceof Error ? err.message : 'Unable to sync queued entry.';
        queue = updateQueuedRequest(
          clientRequestId,
          { status: 'failed', lastError: msg },
          store
        );
        params.onQueueChange?.(queue);
        failedCount++;
      }
    }

    return {
      syncedCount,
      failedCount,
      abortedOffline,
      remainingCount: getQueuedRequests(store).length,
    };
  })().finally(() => {
    inFlightSyncPromise = null;
  });

  return inFlightSyncPromise;
}
