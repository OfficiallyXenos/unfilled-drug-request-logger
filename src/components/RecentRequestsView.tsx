import { Pencil, RotateCw, Search, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch, isOfflineError } from '../lib/api.ts';
import type { QueuedDrugRequest } from '../lib/offline-queue.ts';
import { formatLagosDateTime } from '../lib/time.ts';
import {
  REQUEST_REASONS,
  type Branch,
  type DrugRequestItem,
} from '../types.ts';
import { EditRequestModal } from './EditRequestModal.tsx';

interface RecentRequestsViewProps {
  activeBranch: Branch;
  branches: Branch[];
  staffLabel: string;
  queuedItems: QueuedDrugRequest[];
  syncVersion: number;
  onRemoveQueuedRequest: (clientRequestId: string) => void;
  onRetryFailed: () => void;
  onNavigateToLog: () => void;
}

export function RecentRequestsView({
  activeBranch,
  branches,
  staffLabel,
  queuedItems,
  syncVersion,
  onRemoveQueuedRequest,
  onRetryFailed,
  onNavigateToLog,
}: RecentRequestsViewProps) {
  const [branchFilter, setBranchFilter] = useState<string>(String(activeBranch.id));
  const [reasonFilter, setReasonFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [items, setItems] = useState<DrugRequestItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [offlineHistoryNote, setOfflineHistoryNote] = useState(false);
  const [editingItem, setEditingItem] = useState<DrugRequestItem | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const loadRequests = useCallback(async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setLoading(false);
      setOfflineHistoryNote(true);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);
    setOfflineHistoryNote(false);
    try {
      const params = new URLSearchParams({
        branchId: branchFilter,
        reason: reasonFilter,
        limit: '100',
      });
      if (search.trim()) {
        params.set('search', search.trim());
      }
      const data = await apiFetch<{ requests: DrugRequestItem[] }>(
        `/api/requests?${params.toString()}`
      );
      setItems(data.requests);
    } catch (err) {
      if (isOfflineError(err)) {
        setOfflineHistoryNote(true);
      } else {
        setError(
          err instanceof Error ? err.message : 'Unable to load recent requests.'
        );
      }
    } finally {
      setLoading(false);
    }
  }, [branchFilter, reasonFilter, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadRequests();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [loadRequests, syncVersion]);

  async function handleDelete(id: number) {
    setDeletingId(id);
    setError(null);
    try {
      await apiFetch(`/api/requests/${id}`, { method: 'DELETE' });
      setConfirmDeleteId(null);
      await loadRequests();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to delete entry.'
      );
    } finally {
      setDeletingId(null);
    }
  }

  const filteredQueued = queuedItems.filter((q) => {
    if (branchFilter !== 'all' && String(q.branchId) !== branchFilter) {
      return false;
    }
    if (reasonFilter !== 'all' && q.reason !== reasonFilter) {
      return false;
    }
    const term = search.trim().toLowerCase();
    if (term) {
      const haystack = `${q.genericName} ${q.requestedBrandText ?? ''} ${q.notes ?? ''}`.toLowerCase();
      if (!haystack.includes(term)) return false;
    }
    return true;
  });

  return (
    <div className="bg-white border border-slate-200 rounded-xl">
      <div className="p-6 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 tracking-tight">
            Recent drug requests
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Review logged requests, fix typos on your branch entries, or audit recent edits.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter drug, brand, or notes..."
              className="pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700 w-56"
            />
          </div>

          <select
            aria-label="Filter by branch"
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
          >
            <option value="all">All branches</option>
            {branches.map((b) => (
              <option key={b.id} value={String(b.id)}>
                {b.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by reason"
            value={reasonFilter}
            onChange={(e) => setReasonFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
          >
            <option value="all">All reasons</option>
            {REQUEST_REASONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="mx-6 mt-4 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5"
        >
          {error}
        </div>
      )}

      {offlineHistoryNote && (
        <div className="mx-6 mt-4 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3.5 py-2">
          Offline mode — showing queued entries stored on this computer. Synced branch history will load when reconnected.
        </div>
      )}

      {loading ? (
        <div className="p-6 space-y-3">
          {[1, 2, 3, 4, 5].map((n) => (
            <div key={n} className="h-11 bg-slate-100 rounded-lg animate-pulse" />
          ))}
        </div>
      ) : items.length === 0 && filteredQueued.length === 0 ? (
        <div className="py-14 px-6 text-center">
          <p className="text-sm font-medium text-slate-800">
            No matching drug requests found
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Adjust your filters or log a new unfulfilled drug request.
          </p>
          <button
            type="button"
            onClick={onNavigateToLog}
            className="mt-4 px-4 py-2 text-sm font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800"
          >
            Log First Entry
          </button>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-600">
                <th className="py-3 px-4 whitespace-nowrap">Timestamp (WAT)</th>
                <th className="py-3 px-4 whitespace-nowrap">Branch</th>
                <th className="py-3 px-4">Drug &amp; spec</th>
                <th className="py-3 px-4">Brand / Alt.</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Qty</th>
                <th className="py-3 px-4 whitespace-nowrap">Reason</th>
                <th className="py-3 px-4">Notes &amp; audit trail</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filteredQueued.map((qItem) => (
                <tr
                  key={`queued-${qItem.clientRequestId}`}
                  className="bg-amber-50/60 hover:bg-amber-50 transition-colors"
                >
                  <td className="py-3 px-4 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                    {formatLagosDateTime(qItem.queuedAt)}
                  </td>
                  <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                    {qItem.branchName}
                  </td>
                  <td className="py-3 px-4">
                    <div className="font-medium text-slate-900">
                      {qItem.genericName}
                    </div>
                    {(qItem.strength || qItem.dosageForm) && (
                      <div className="text-xs text-slate-600">
                        {[qItem.strength, qItem.dosageForm]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    )}
                    <div className="text-xs text-amber-800">
                      {qItem.status === 'syncing'
                        ? 'Syncing now...'
                        : qItem.status === 'failed'
                          ? 'Sync failed (retry needed)'
                          : 'Queued locally · Waiting to sync'}
                    </div>
                  </td>
                  <td className="py-3 px-4 text-slate-700">
                    <div>
                      {qItem.requestedBrandText || (
                        <span className="text-slate-400">—</span>
                      )}
                    </div>
                    {typeof qItem.alternativeAccepted === 'boolean' && (
                      <div className="text-xs text-slate-500">
                        Alt accepted: {qItem.alternativeAccepted ? 'Yes' : 'No'}
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                    {qItem.quantityRequested ?? (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    <span className="text-xs font-medium text-amber-800">
                      {qItem.reason}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-600 max-w-xs">
                    {qItem.notes && <p className="text-slate-700">{qItem.notes}</p>}
                    {qItem.createdByLabel && (
                      <p className="text-slate-500">Logged by {qItem.createdByLabel}</p>
                    )}
                    {qItem.lastError && (
                      <p className="text-red-700 mt-0.5">{qItem.lastError}</p>
                    )}
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-2">
                      {qItem.status === 'failed' && (
                        <button
                          type="button"
                          onClick={onRetryFailed}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-amber-900 border border-amber-300 bg-white rounded-md hover:bg-amber-50"
                        >
                          <RotateCw className="w-3 h-3" />
                          <span>Retry</span>
                        </button>
                      )}
                      {qItem.status !== 'syncing' && (
                        <button
                          type="button"
                          onClick={() => onRemoveQueuedRequest(qItem.clientRequestId)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-red-700 border border-red-200 bg-white rounded-md hover:bg-red-50"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Remove</span>
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}

              {items.map((item) => (
                <tr key={item.id} className="hover:bg-slate-50/80 transition-colors">
                  <td className="py-3 px-4 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                    {formatLagosDateTime(item.createdAt)}
                  </td>
                  <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                    {item.branchName}
                  </td>
                  <td className="py-3 px-4">
                    <div className="font-medium text-slate-900">
                      {item.genericName}
                    </div>
                    {(item.strength || item.dosageForm) && (
                      <div className="text-xs text-slate-600">
                        {[item.strength, item.dosageForm]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-4 text-slate-700">
                    <div>
                      {item.requestedBrandText || (
                        <span className="text-slate-400">—</span>
                      )}
                    </div>
                    {typeof item.alternativeAccepted === 'boolean' && (
                      <div className="text-xs text-slate-500">
                        Alt accepted: {item.alternativeAccepted ? 'Yes' : 'No'}
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                    {item.quantityRequested ?? (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    <span
                      className={`text-xs font-medium ${
                        item.reason === 'Out of stock'
                          ? 'text-amber-700'
                          : item.reason === 'Not stocked'
                            ? 'text-slate-800'
                            : 'text-teal-700'
                      }`}
                    >
                      {item.reason}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-600 max-w-xs">
                    {item.notes && <p className="text-slate-700">{item.notes}</p>}
                    {item.createdByLabel && (
                      <p className="text-slate-400">
                        Logged by {item.createdByLabel}
                      </p>
                    )}
                    {item.lastEditedAt && (
                      <p className="text-slate-500 mt-0.5">
                        Edited by {item.editedByLabel || 'Staff'} ·{' '}
                        <span className="font-mono tabular-nums">
                          {formatLagosDateTime(item.lastEditedAt)}
                        </span>
                      </p>
                    )}
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-2">
                      {item.canEdit && (
                        <button
                          type="button"
                          onClick={() => setEditingItem(item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:border-teal-300 hover:text-teal-700"
                        >
                          <Pencil className="w-3 h-3" />
                          <span>Edit</span>
                        </button>
                      )}

                      {item.canDelete &&
                        (confirmDeleteId === item.id ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={deletingId === item.id}
                              onClick={() => handleDelete(item.id)}
                              className="px-2 py-1 text-xs font-semibold text-white bg-red-600 rounded hover:bg-red-700"
                            >
                              {deletingId === item.id ? '...' : 'Confirm'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 text-xs text-slate-600 border border-slate-200 rounded hover:bg-slate-100"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(item.id)}
                            aria-label={`Delete request ${item.id}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-red-700 border border-red-200 rounded-md hover:bg-red-50"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Delete</span>
                          </button>
                        ))}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editingItem && (
        <EditRequestModal
          request={editingItem}
          defaultEditorLabel={staffLabel}
          onClose={() => setEditingItem(null)}
          onSaved={async () => {
            setEditingItem(null);
            await loadRequests();
          }}
        />
      )}
    </div>
  );
}
