import { Building2, CheckCircle2, CloudOff, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './components/AuthContext.tsx';
import { BranchSelector } from './components/BranchSelector.tsx';
import { CatalogAdminView } from './components/CatalogAdminView.tsx';
import { LogRequestView } from './components/LogRequestView.tsx';
import { RecentRequestsView } from './components/RecentRequestsView.tsx';
import { ReportsView } from './components/ReportsView.tsx';
import { apiFetch, isOfflineError } from './lib/api.ts';
import {
  getSavedBranch,
  getSavedStaffLabel,
  saveBranch,
  saveStaffLabel,
} from './lib/branch-storage.ts';
import {
  cacheBranches,
  cacheCatalogDrugs,
  enqueueOfflineRequest,
  getCachedBranches,
  getQueuedRequests,
  normalizeStaleQueuedRequests,
  OFFLINE_QUEUE_STORAGE_KEY,
  removeQueuedRequest,
  retryFailedQueuedRequests,
  runOfflineSync,
  type QueuedDrugRequest,
} from './lib/offline-queue.ts';
import type { Branch, Drug } from './types.ts';

type AppTab = 'log' | 'recent' | 'reports' | 'catalog';

const DEFAULT_BRANCHES: Branch[] = [
  { id: 1, slug: 'awotan', name: 'Awotan' },
  { id: 2, slug: 'alapata', name: 'Alapata' },
];

function WorkspaceApp() {
  const { branchPasscodeRequired } = useAuth();

  const [branches, setBranches] = useState<Branch[]>(() => {
    const cached = getCachedBranches();
    return cached.length > 0 ? cached : DEFAULT_BRANCHES;
  });
  const [activeBranch, setActiveBranch] = useState<Branch | null>(() =>
    getSavedBranch()
  );
  const [changingBranch, setChangingBranch] = useState(false);
  const [branchesLoading, setBranchesLoading] = useState(false);
  const [branchesError, setBranchesError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<AppTab>('log');
  const [staffLabel, setStaffLabel] = useState<string>(() =>
    getSavedStaffLabel()
  );

  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [queuedItems, setQueuedItems] = useState<QueuedDrugRequest[]>(() =>
    normalizeStaleQueuedRequests()
  );
  const [syncingQueue, setSyncingQueue] = useState(false);
  const [syncVersion, setSyncVersion] = useState(0);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);

  const loadBranches = useCallback(async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const cached = getCachedBranches();
      if (cached.length > 0) {
        setBranches(cached);
        setBranchesError(null);
      }
      return;
    }

    setBranchesLoading(true);
    setBranchesError(null);
    try {
      const data = await apiFetch<{ branches: Branch[] }>('/api/branches');
      setBranches(data.branches);
      cacheBranches(data.branches);
      const saved = getSavedBranch();
      if (saved) {
        const matched = data.branches.find(
          (b) => b.id === saved.id || b.slug === saved.slug
        );
        if (matched) {
          setActiveBranch(matched);
          saveBranch(matched);
        } else {
          setActiveBranch(null);
        }
      }
    } catch (err) {
      if (isOfflineError(err)) {
        const cached = getCachedBranches();
        if (cached.length > 0) {
          setBranches(cached);
          setBranchesError(null);
        } else if (getSavedBranch()) {
          setBranches([getSavedBranch()!]);
          setBranchesError(null);
        }
      } else {
        setBranchesError(
          err instanceof Error ? err.message : 'Unable to load pharmacy branches.'
        );
      }
    } finally {
      setBranchesLoading(false);
    }
  }, []);

  const refreshOfflineCatalogCache = useCallback(async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    try {
      const snapshot = await apiFetch<{ drugs: Drug[] }>(
        '/api/drugs/catalog-snapshot'
      );
      if (Array.isArray(snapshot.drugs) && snapshot.drugs.length > 0) {
        cacheCatalogDrugs(snapshot.drugs);
      }
    } catch {
      // ignore non-fatal background cache refresh errors
    }
  }, []);

  const syncNow = useCallback(async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setIsOnline(false);
      return;
    }

    const pending = getQueuedRequests().filter((q) => q.status === 'pending');
    if (pending.length === 0) {
      setQueuedItems(getQueuedRequests());
      return;
    }

    setSyncingQueue(true);
    try {
      const result = await runOfflineSync({
        submitItem: async (item) => {
          await apiFetch('/api/requests', {
            method: 'POST',
            body: JSON.stringify({
              branchId: item.branchId,
              drugId: item.drugId,
              inlineDrug: item.inlineDrug ?? null,
              strength: item.strength ?? null,
              dosageForm: item.dosageForm ?? null,
              requestedBrandText: item.requestedBrandText,
              reason: item.reason,
              alternativeAccepted: item.alternativeAccepted ?? null,
              quantityRequested: item.quantityRequested ?? null,
              notes: item.notes,
              createdByLabel: item.createdByLabel,
              clientRequestId: item.clientRequestId,
              clientCreatedAt: item.queuedAt,
            }),
          });
        },
        onQueueChange: (next) => {
          setQueuedItems(next);
        },
      });

      if (result.abortedOffline) {
        setIsOnline(false);
      } else {
        setIsOnline(true);
      }

      if (result.syncedCount > 0) {
        setSyncVersion((v) => v + 1);
        setSyncNotice(
          result.syncedCount === 1
            ? 'Synced 1 queued request.'
            : `Synced ${result.syncedCount} queued requests.`
        );
        void refreshOfflineCatalogCache();
      }
    } finally {
      setSyncingQueue(false);
      setQueuedItems(getQueuedRequests());
    }
  }, [refreshOfflineCatalogCache]);

  useEffect(() => {
    void loadBranches();
    void refreshOfflineCatalogCache();
    void syncNow();
  }, [loadBranches, refreshOfflineCatalogCache, syncNow]);

  useEffect(() => {
    function handleOnline() {
      setIsOnline(true);
      void loadBranches();
      void syncNow();
    }
    function handleOffline() {
      setIsOnline(false);
    }
    function handleVisibility() {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        setIsOnline(true);
        void syncNow();
      }
    }
    function handleStorage(e: StorageEvent) {
      if (e.key === OFFLINE_QUEUE_STORAGE_KEY) {
        setQueuedItems(getQueuedRequests());
      }
    }

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('storage', handleStorage);
    };
  }, [loadBranches, syncNow]);

  // Periodic background retry every 15s while entries are waiting and browser reports online
  useEffect(() => {
    const hasPending = queuedItems.some((q) => q.status === 'pending');
    if (!hasPending) return;

    const timer = window.setInterval(() => {
      if (navigator.onLine) {
        setIsOnline(true);
        void syncNow();
      }
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [queuedItems, syncNow]);

  useEffect(() => {
    if (!syncNotice) return;
    const timer = window.setTimeout(() => setSyncNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [syncNotice]);

  function handleBranchSelect(branch: Branch) {
    saveBranch(branch);
    setActiveBranch(branch);
    setChangingBranch(false);
  }

  function handleStaffLabelChange(next: string) {
    setStaffLabel(next);
    saveStaffLabel(next);
  }

  function handleEnqueueRequest(
    entry: Omit<QueuedDrugRequest, 'status' | 'attempts' | 'lastError'>
  ): number {
    const next = enqueueOfflineRequest(entry);
    setQueuedItems(next);
    setSyncNotice(null);
    return next.length;
  }

  function handleRemoveQueuedRequest(clientRequestId: string) {
    const next = removeQueuedRequest(clientRequestId);
    setQueuedItems(next);
  }

  function handleRetryFailed() {
    const next = retryFailedQueuedRequests();
    setQueuedItems(next);
    void syncNow();
  }

  const showBranchPicker = !activeBranch || changingBranch;
  const waitingCount = queuedItems.length;
  const failedCount = queuedItems.filter((q) => q.status === 'failed').length;
  const showSyncBar = !isOnline || waitingCount > 0 || Boolean(syncNotice);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <header className="bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#log"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('log');
            }}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            Minarets Pharmacy
          </a>

          {!showBranchPicker && (
            <nav
              aria-label="Primary navigation"
              className="flex items-center gap-6 text-sm font-medium text-slate-600 overflow-x-auto"
            >
              <button
                type="button"
                onClick={() => setActiveTab('log')}
                className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'log'
                    ? 'border-teal-700 text-slate-900'
                    : 'border-transparent hover:text-slate-900'
                }`}
              >
                Log Request
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('recent')}
                className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'recent'
                    ? 'border-teal-700 text-slate-900'
                    : 'border-transparent hover:text-slate-900'
                }`}
              >
                Recent Entries
                {waitingCount > 0 && (
                  <span className="ml-1.5 font-mono text-xs tabular-nums text-amber-700">
                    ({waitingCount})
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('reports')}
                className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'reports'
                    ? 'border-teal-700 text-slate-900'
                    : 'border-transparent hover:text-slate-900'
                }`}
              >
                Monthly Reports
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('catalog')}
                className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'catalog'
                    ? 'border-teal-700 text-slate-900'
                    : 'border-transparent hover:text-slate-900'
                }`}
              >
                Drug Catalog
              </button>
            </nav>
          )}

          {!showBranchPicker && activeBranch && (
            <div className="flex items-center shrink-0">
              <button
                type="button"
                onClick={() => setChangingBranch(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
              >
                <Building2 className="w-3.5 h-3.5 text-teal-700" />
                <span>Switch branch</span>
              </button>
            </div>
          )}
        </div>
      </header>

      {!showBranchPicker && activeBranch && (
        <div className="bg-white border-b border-slate-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
            <div className="flex items-center gap-2">
              <Building2 className="w-3.5 h-3.5 text-teal-700 shrink-0" />
              <span>
                Active branch:{' '}
                <strong className="font-semibold text-slate-900">
                  {activeBranch.name}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => setChangingBranch(true)}
                className="font-medium text-teal-700 hover:text-teal-800 underline underline-offset-2 whitespace-nowrap"
              >
                Change branch
              </button>
            </div>
          </div>
        </div>
      )}

      {showSyncBar && (
        <div
          role="status"
          className={`border-b ${
            !isOnline || waitingCount > 0
              ? 'bg-amber-50 border-amber-200 text-amber-950'
              : 'bg-emerald-50 border-emerald-200 text-emerald-950'
          }`}
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2.5">
              {!isOnline ? (
                <CloudOff className="w-4 h-4 text-amber-800 shrink-0" />
              ) : waitingCount > 0 ? (
                <RefreshCw
                  className={`w-4 h-4 text-amber-800 shrink-0 ${
                    syncingQueue ? 'animate-spin' : ''
                  }`}
                />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              )}

              <div>
                {!isOnline ? (
                  <span>
                    <strong className="font-semibold">Connection lost</strong>
                    {' · '}
                    New requests are saved on this computer and will sync automatically when internet returns.
                  </span>
                ) : waitingCount > 0 ? (
                  <span>
                    {syncingQueue
                      ? 'Syncing queued entries to the server...'
                      : 'Internet reconnected · Ready to sync queued entries.'}
                  </span>
                ) : (
                  <span className="font-medium">{syncNotice}</span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              {waitingCount > 0 && (
                <span className="font-mono font-semibold tabular-nums text-amber-900">
                  {waitingCount} {waitingCount === 1 ? 'entry' : 'entries'} waiting
                </span>
              )}

              {failedCount > 0 && isOnline && !syncingQueue && (
                <button
                  type="button"
                  onClick={handleRetryFailed}
                  className="px-2.5 py-1 font-medium bg-white border border-amber-300 rounded-md text-amber-900 hover:bg-amber-100 transition-colors"
                >
                  Retry failed ({failedCount})
                </button>
              )}

              {isOnline && waitingCount > 0 && (
                <button
                  type="button"
                  disabled={syncingQueue}
                  onClick={() => void syncNow()}
                  className="px-2.5 py-1 font-semibold bg-amber-900 text-white rounded-md hover:bg-amber-800 disabled:opacity-50 transition-colors"
                >
                  {syncingQueue ? 'Syncing...' : 'Sync now'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-8">
        {branchesError ? (
          <div
            role="alert"
            className="bg-white border border-red-200 rounded-xl p-6 text-sm text-red-700"
          >
            {branchesError}
          </div>
        ) : branchesLoading && branches.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-500">
            Loading branch configuration...
          </div>
        ) : showBranchPicker ? (
          <BranchSelector
            branches={branches}
            currentBranch={activeBranch}
            branchPasscodeRequired={branchPasscodeRequired}
            canCancel={Boolean(activeBranch)}
            onSelect={handleBranchSelect}
            onCancel={() => setChangingBranch(false)}
          />
        ) : (
          <>
            {activeTab === 'log' && activeBranch && (
              <LogRequestView
                activeBranch={activeBranch}
                staffLabel={staffLabel}
                isOnline={isOnline}
                queuedItems={queuedItems}
                syncVersion={syncVersion}
                onStaffLabelChange={handleStaffLabelChange}
                onEnqueueRequest={handleEnqueueRequest}
                onRemoveQueuedRequest={handleRemoveQueuedRequest}
                onConnectionLost={() => setIsOnline(false)}
                onViewAllRecent={() => setActiveTab('recent')}
              />
            )}
            {activeTab === 'recent' && activeBranch && (
              <RecentRequestsView
                activeBranch={activeBranch}
                branches={branches}
                staffLabel={staffLabel}
                queuedItems={queuedItems}
                syncVersion={syncVersion}
                onRemoveQueuedRequest={handleRemoveQueuedRequest}
                onRetryFailed={handleRetryFailed}
                onNavigateToLog={() => setActiveTab('log')}
              />
            )}
            {activeTab === 'reports' && activeBranch && (
              <ReportsView branches={branches} activeBranch={activeBranch} />
            )}
            {activeTab === 'catalog' && <CatalogAdminView />}
          </>
        )}
      </main>
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <WorkspaceApp />
    </AuthProvider>
  );
}
