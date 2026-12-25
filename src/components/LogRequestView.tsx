import { CheckCircle2, Clock, Pencil, Trash2 } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { apiFetch, isOfflineError } from '../lib/api.ts';
import {
  generateClientRequestId,
  type QueuedDrugRequest,
} from '../lib/offline-queue.ts';
import {
  COMMON_DOSAGE_FORMS,
  formatLagosDate,
  formatLagosDateTime,
  formatLagosTime,
  getLagosDateString,
} from '../lib/time.ts';
import {
  REQUEST_REASONS,
  type Branch,
  type Drug,
  type DrugRequestItem,
  type RequestReason,
} from '../types.ts';
import { BrandAutocomplete } from './BrandAutocomplete.tsx';
import { DrugAutocomplete } from './DrugAutocomplete.tsx';
import { EditRequestModal } from './EditRequestModal.tsx';

interface LogRequestViewProps {
  activeBranch: Branch;
  staffLabel: string;
  isOnline: boolean;
  queuedItems: QueuedDrugRequest[];
  syncVersion: number;
  onStaffLabelChange: (label: string) => void;
  onEnqueueRequest: (
    item: Omit<QueuedDrugRequest, 'status' | 'attempts' | 'lastError'>
  ) => number;
  onRemoveQueuedRequest: (clientRequestId: string) => void;
  onConnectionLost: () => void;
  onViewAllRecent: () => void;
}

export function LogRequestView({
  activeBranch,
  staffLabel,
  isOnline,
  queuedItems,
  syncVersion,
  onStaffLabelChange,
  onEnqueueRequest,
  onRemoveQueuedRequest,
  onConnectionLost,
  onViewAllRecent,
}: LogRequestViewProps) {
  const drugInputRef = useRef<HTMLInputElement>(null);
  const brandInputRef = useRef<HTMLInputElement>(null);
  const altYesButtonRef = useRef<HTMLButtonElement>(null);
  const formDatalistId = useId();

  const [selectedDrug, setSelectedDrug] = useState<Drug | null>(null);
  const [strength, setStrength] = useState('');
  const [dosageForm, setDosageForm] = useState('');
  const [reason, setReason] = useState<RequestReason>('Out of stock');
  const [requestedBrandText, setRequestedBrandText] = useState('');
  const [alternativeAccepted, setAlternativeAccepted] = useState<boolean | null>(
    null
  );

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [queuedMsg, setQueuedMsg] = useState<string | null>(null);

  const [todayClock, setTodayClock] = useState(() => new Date());
  const [todayEntries, setTodayEntries] = useState<DrugRequestItem[]>([]);
  const [loadingRecent, setLoadingRecent] = useState(true);
  const [offlineRecentNotice, setOfflineRecentNotice] = useState(false);
  const [editingItem, setEditingItem] = useState<DrugRequestItem | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  // Focus drug input immediately on mount for 10-second keyboard entry
  useEffect(() => {
    requestAnimationFrame(() => drugInputRef.current?.focus());
  }, [activeBranch.id]);

  // Keep Africa/Lagos automatic clock updated
  useEffect(() => {
    const timer = window.setInterval(() => setTodayClock(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const todayLagosDate = getLagosDateString(todayClock);

  const loadTodayEntries = useCallback(async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setLoadingRecent(false);
      setOfflineRecentNotice(true);
      return;
    }

    setLoadingRecent(true);
    setOfflineRecentNotice(false);
    try {
      const data = await apiFetch<{ requests: DrugRequestItem[] }>(
        `/api/requests?branchId=${activeBranch.id}&date=${todayLagosDate}&limit=50`
      );
      setTodayEntries(data.requests);
    } catch (err) {
      if (isOfflineError(err)) {
        setOfflineRecentNotice(true);
      } else {
        setTodayEntries([]);
      }
    } finally {
      setLoadingRecent(false);
    }
  }, [activeBranch.id, todayLagosDate]);

  useEffect(() => {
    void loadTodayEntries();
  }, [loadTodayEntries, syncVersion]);

  function resetFormAndFocusDrug() {
    setSelectedDrug(null);
    setStrength('');
    setDosageForm('');
    setRequestedBrandText('');
    setAlternativeAccepted(null);
    requestAnimationFrame(() => drugInputRef.current?.focus());
  }

  async function handleDeleteEntry(id: number) {
    setDeletingId(id);
    setError(null);
    try {
      await apiFetch(`/api/requests/${id}`, { method: 'DELETE' });
      setConfirmDeleteId(null);
      await loadTodayEntries();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete entry.');
    } finally {
      setDeletingId(null);
    }
  }

  function handleReasonRadioKeyDown(
    e: KeyboardEvent<HTMLButtonElement>,
    idx: number
  ) {
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      const nextIdx = (idx + 1) % REQUEST_REASONS.length;
      const nextReason = REQUEST_REASONS[nextIdx];
      setReason(nextReason);
      const nextBtn = e.currentTarget.parentElement?.children[nextIdx] as
        | HTMLButtonElement
        | undefined;
      nextBtn?.focus();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      const prevIdx =
        (idx - 1 + REQUEST_REASONS.length) % REQUEST_REASONS.length;
      const prevReason = REQUEST_REASONS[prevIdx];
      setReason(prevReason);
      const prevBtn = e.currentTarget.parentElement?.children[prevIdx] as
        | HTMLButtonElement
        | undefined;
      prevBtn?.focus();
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setQueuedMsg(null);

    if (!selectedDrug) {
      setError('Select a drug from the catalog or add an unlisted drug first.');
      drugInputRef.current?.focus();
      return;
    }

    const isBrandUnavailable = reason === 'Brand not available';
    const cleanBrand = requestedBrandText.trim() || null;

    if (isBrandUnavailable && !cleanBrand) {
      setError('Enter the brand requested when "Brand not available" is selected.');
      brandInputRef.current?.focus();
      return;
    }

    if (alternativeAccepted === null) {
      setError('Select whether an alternative was accepted (Yes or No).');
      altYesButtonRef.current?.focus();
      return;
    }

    const clientRequestId = generateClientRequestId();
    const clientCreatedAt = new Date().toISOString();
    const cleanStrength = strength.trim() || null;
    const cleanDosageForm = dosageForm.trim() || null;
    const cleanStaffLabel = staffLabel.trim() || null;

    const inlineDrug =
      selectedDrug.id <= 0
        ? {
            genericName: selectedDrug.genericName,
            activeIngredient:
              selectedDrug.activeIngredient || selectedDrug.genericName,
            strength: cleanStrength ?? selectedDrug.strength ?? undefined,
            dosageForm: cleanDosageForm ?? selectedDrug.dosageForm ?? undefined,
            brand: cleanBrand ?? selectedDrug.brands[0] ?? undefined,
          }
        : null;

    const queueEntry: Omit<
      QueuedDrugRequest,
      'status' | 'attempts' | 'lastError'
    > = {
      clientRequestId,
      branchId: activeBranch.id,
      branchName: activeBranch.name,
      drugId: selectedDrug.id,
      genericName: selectedDrug.genericName,
      activeIngredient:
        selectedDrug.activeIngredient || selectedDrug.genericName,
      strength: cleanStrength,
      dosageForm: cleanDosageForm,
      inlineDrug,
      requestedBrandText: cleanBrand,
      reason,
      alternativeAccepted,
      quantityRequested: null,
      notes: null,
      createdByLabel: cleanStaffLabel,
      queuedAt: clientCreatedAt,
    };

    const browserOffline =
      !isOnline || (typeof navigator !== 'undefined' && navigator.onLine === false);

    if (browserOffline) {
      const waitingTotal = onEnqueueRequest(queueEntry);
      setQueuedMsg(
        `Offline — queued ${selectedDrug.genericName} (${waitingTotal} waiting to sync).`
      );
      resetFormAndFocusDrug();
      return;
    }

    setSubmitting(true);
    try {
      await apiFetch('/api/requests', {
        method: 'POST',
        body: JSON.stringify({
          branchId: activeBranch.id,
          drugId: selectedDrug.id,
          inlineDrug,
          strength: cleanStrength,
          dosageForm: cleanDosageForm,
          requestedBrandText: cleanBrand,
          reason,
          alternativeAccepted,
          quantityRequested: null,
          notes: null,
          createdByLabel: cleanStaffLabel,
          clientRequestId,
          clientCreatedAt,
        }),
      });

      const specSuffix = [cleanStrength, cleanDosageForm]
        .filter(Boolean)
        .join(' · ');
      setSuccessMsg(
        `Saved ${selectedDrug.genericName}${specSuffix ? ` (${specSuffix})` : ''} — ${reason} for ${activeBranch.name}.`
      );
      resetFormAndFocusDrug();
      await loadTodayEntries();
    } catch (err) {
      if (isOfflineError(err)) {
        onConnectionLost();
        const waitingTotal = onEnqueueRequest(queueEntry);
        setQueuedMsg(
          `Connection dropped — queued ${selectedDrug.genericName} (${waitingTotal} waiting to sync).`
        );
        resetFormAndFocusDrug();
      } else {
        setError(
          err instanceof Error ? err.message : 'Unable to save drug request.'
        );
      }
    } finally {
      setSubmitting(false);
    }
  }

  const queuedTodayForBranch = queuedItems.filter(
    (item) =>
      item.branchId === activeBranch.id &&
      getLagosDateString(item.queuedAt) === todayLagosDate
  );

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
      <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
        <div className="pb-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-2">
          <div>
            <h1 className="text-xl font-semibold text-slate-900 tracking-tight">
              Log unfulfilled drug request
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Branch: <span className="font-semibold text-slate-900">{activeBranch.name}</span>
            </p>
          </div>
          <p className="text-xs font-mono tabular-nums text-slate-500">
            Auto time: {formatLagosDateTime(todayClock)} (Africa/Lagos)
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-5">
          <DrugAutocomplete
            inputRef={drugInputRef}
            selectedDrug={selectedDrug}
            onSelect={(drug) => {
              setSelectedDrug(drug);
              if (drug) {
                setStrength(drug.strength ?? '');
                setDosageForm(drug.dosageForm ?? '');
              } else {
                setStrength('');
                setDosageForm('');
              }
              setError(null);
            }}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="request-strength"
                className="block text-xs font-medium text-slate-600 mb-1"
              >
                Strength (optional)
              </label>
              <input
                id="request-strength"
                type="text"
                maxLength={80}
                value={strength}
                onChange={(e) => setStrength(e.target.value)}
                placeholder="e.g. 500 mg"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
              />
            </div>

            <div>
              <label
                htmlFor="request-dosage-form"
                className="block text-xs font-medium text-slate-600 mb-1"
              >
                Dosage form (optional)
              </label>
              <input
                id="request-dosage-form"
                type="text"
                list={formDatalistId}
                maxLength={80}
                value={dosageForm}
                onChange={(e) => setDosageForm(e.target.value)}
                placeholder="e.g. Tablet, Syrup"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
              />
              <datalist id={formDatalistId}>
                {COMMON_DOSAGE_FORMS.map((form) => (
                  <option key={form} value={form} />
                ))}
              </datalist>
            </div>
          </div>

          <BrandAutocomplete
            inputRef={brandInputRef}
            required={reason === 'Brand not available'}
            label="Brand requested"
            value={requestedBrandText}
            selectedDrug={selectedDrug}
            onChange={setRequestedBrandText}
            onDrugResolved={(drug, brandName) => {
              setSelectedDrug(drug);
              if (drug.strength) setStrength(drug.strength);
              if (drug.dosageForm) setDosageForm(drug.dosageForm);
              setRequestedBrandText(brandName);
              setError(null);
            }}
          />

          <div>
            <span
              id="reason-group-label"
              className="block text-sm font-medium text-slate-700 mb-2"
            >
              Reason <span className="text-red-600">*</span>
            </span>
            <div
              role="radiogroup"
              aria-labelledby="reason-group-label"
              className="grid grid-cols-1 sm:grid-cols-3 gap-2.5"
            >
              {REQUEST_REASONS.map((item, idx) => {
                const active = reason === item;
                return (
                  <button
                    key={item}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => {
                      setReason(item);
                      setError(null);
                      if (
                        item === 'Brand not available' &&
                        !requestedBrandText.trim()
                      ) {
                        requestAnimationFrame(() => brandInputRef.current?.focus());
                      }
                    }}
                    onKeyDown={(e) => handleReasonRadioKeyDown(e, idx)}
                    className={`px-3.5 py-2.5 text-sm font-medium rounded-lg border transition-colors text-center whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 ${
                      active
                        ? 'border-teal-700 bg-teal-700 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {item}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <span
              id="alt-accepted-label"
              className="block text-sm font-medium text-slate-700 mb-2"
            >
              Accepted alternative <span className="text-red-600">*</span>
            </span>
            <div
              role="radiogroup"
              aria-labelledby="alt-accepted-label"
              className="grid grid-cols-2 gap-2.5 sm:max-w-xs"
            >
              {[
                { value: true, label: 'Yes' },
                { value: false, label: 'No' },
              ].map((opt, idx) => {
                const selected = alternativeAccepted === opt.value;
                return (
                  <button
                    key={opt.label}
                    ref={idx === 0 ? altYesButtonRef : undefined}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => {
                      setAlternativeAccepted(opt.value);
                      setError(null);
                    }}
                    onKeyDown={(e) => {
                      if (
                        e.key === 'ArrowRight' ||
                        e.key === 'ArrowLeft' ||
                        e.key === 'ArrowUp' ||
                        e.key === 'ArrowDown'
                      ) {
                        e.preventDefault();
                        const nextVal = !opt.value;
                        setAlternativeAccepted(nextVal);
                        setError(null);
                        const siblingIdx = idx === 0 ? 1 : 0;
                        const btn = e.currentTarget.parentElement?.children[
                          siblingIdx
                        ] as HTMLButtonElement | undefined;
                        btn?.focus();
                      }
                    }}
                    className={`px-4 py-2.5 text-sm font-medium rounded-lg border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 ${
                      selected
                        ? 'border-teal-700 bg-teal-700 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-1 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-center gap-2">
              <label
                htmlFor="staff-label"
                className="text-xs font-medium text-slate-500 whitespace-nowrap"
              >
                Staff label:
              </label>
              <input
                id="staff-label"
                type="text"
                maxLength={80}
                value={staffLabel}
                onChange={(e) => onStaffLabelChange(e.target.value)}
                placeholder="Optional (remembered)"
                className="w-44 px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
              />
            </div>

            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setSuccessMsg(null);
                  setQueuedMsg(null);
                  resetFormAndFocusDrug();
                }}
                className="px-4 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
              >
                Reset
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-6 py-2.5 text-sm font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                {submitting
                  ? 'Saving...'
                  : !isOnline
                    ? 'Save to Queue'
                    : 'Save Request'}
              </button>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5"
            >
              {error}
            </div>
          )}

          {queuedMsg && (
            <div
              role="status"
              className="flex items-center gap-2 text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3.5 py-2.5"
            >
              <Clock className="w-4 h-4 text-amber-700 shrink-0" />
              <span>{queuedMsg}</span>
            </div>
          )}

          {successMsg && (
            <div
              role="status"
              className="flex items-center gap-2 text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3.5 py-2.5"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}
        </form>
      </section>

      <aside className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex items-center justify-between pb-4 border-b border-slate-200">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Today&apos;s entries — {activeBranch.name}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
              {formatLagosDate(todayClock)} (Africa/Lagos)
            </p>
          </div>
          <button
            type="button"
            onClick={onViewAllRecent}
            className="text-xs font-medium text-teal-700 hover:text-teal-800 whitespace-nowrap shrink-0"
          >
            View all
          </button>
        </div>

        {queuedTodayForBranch.length > 0 && (
          <div className="mt-3 pb-3 border-b border-slate-200">
            <p className="text-xs font-medium text-amber-800 mb-2">
              Waiting on this computer ({queuedTodayForBranch.length})
            </p>
            <ul className="divide-y divide-amber-100 bg-amber-50/70 border border-amber-200 rounded-lg">
              {queuedTodayForBranch.map((qItem) => (
                <li
                  key={qItem.clientRequestId}
                  className="px-3 py-2.5 flex items-start justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 truncate">
                      {qItem.genericName}
                      {(qItem.strength || qItem.dosageForm) && (
                        <span className="font-normal text-slate-600">
                          {' '}
                          · {[qItem.strength, qItem.dosageForm].filter(Boolean).join(' ')}
                        </span>
                      )}
                    </p>
                    <div className="mt-0.5 text-xs text-slate-600 flex flex-wrap items-center gap-x-1.5">
                      <span className="font-medium text-amber-800">
                        {qItem.status === 'syncing'
                          ? 'Syncing...'
                          : qItem.status === 'failed'
                            ? 'Sync failed'
                            : 'Waiting to sync'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{qItem.reason}</span>
                      {qItem.requestedBrandText && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Brand: {qItem.requestedBrandText}</span>
                        </>
                      )}
                      {typeof qItem.alternativeAccepted === 'boolean' && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>
                            Alt: {qItem.alternativeAccepted ? 'Yes' : 'No'}
                          </span>
                        </>
                      )}
                      {qItem.quantityRequested && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            Qty: {qItem.quantityRequested}
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {formatLagosTime(qItem.queuedAt)} WAT
                      </span>
                    </div>
                    {qItem.lastError && (
                      <p className="mt-0.5 text-xs text-red-700">{qItem.lastError}</p>
                    )}
                  </div>

                  {qItem.status !== 'syncing' && (
                    <button
                      type="button"
                      aria-label={`Remove queued entry for ${qItem.genericName}`}
                      onClick={() => onRemoveQueuedRequest(qItem.clientRequestId)}
                      className="p-1 text-slate-400 hover:text-red-700 rounded shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        {offlineRecentNotice && (
          <p className="mt-3 text-xs text-slate-500">
            Synced entries will load when the connection returns.
          </p>
        )}

        {loadingRecent ? (
          <div className="py-8 space-y-3">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-14 bg-slate-100 rounded-lg animate-pulse" />
            ))}
          </div>
        ) : todayEntries.length === 0 ? (
          queuedTodayForBranch.length === 0 && (
            <div className="py-10 text-center">
              <p className="text-sm font-medium text-slate-700">
                No entries logged today for {activeBranch.name}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Use the form on the left to record today&apos;s first request.
              </p>
            </div>
          )
        ) : (
          <ul className="divide-y divide-slate-100 mt-2">
            {todayEntries.map((item) => (
              <li
                key={item.id}
                className="py-3 flex items-start justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900 truncate">
                    {item.genericName}
                    {(item.strength || item.dosageForm) && (
                      <span className="font-normal text-slate-600">
                        {' '}
                        · {[item.strength, item.dosageForm].filter(Boolean).join(' ')}
                      </span>
                    )}
                  </p>
                  <div className="mt-0.5 text-xs text-slate-500 flex flex-wrap items-center gap-x-1.5">
                    <span className="font-medium text-slate-700">
                      {item.reason}
                    </span>
                    {item.requestedBrandText && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Brand: {item.requestedBrandText}</span>
                      </>
                    )}
                    {typeof item.alternativeAccepted === 'boolean' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>
                          Alt accepted: {item.alternativeAccepted ? 'Yes' : 'No'}
                        </span>
                      </>
                    )}
                    {item.quantityRequested && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          Qty: {item.quantityRequested}
                        </span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {formatLagosTime(item.createdAt)} WAT
                    </span>
                  </div>
                  {item.notes && (
                    <p className="mt-0.5 text-xs text-slate-600 truncate">
                      {item.notes}
                    </p>
                  )}
                  {item.editedByLabel && (
                    <p className="mt-0.5 text-xs text-slate-400">
                      Edited by {item.editedByLabel}
                    </p>
                  )}
                </div>

                {(item.canEdit || item.canDelete) && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    {item.canEdit && (
                      <button
                        type="button"
                        aria-label={`Edit ${item.genericName}`}
                        onClick={() => setEditingItem(item)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-600 hover:text-teal-700 border border-slate-200 rounded-md hover:border-teal-200 transition-colors"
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
                            onClick={() => handleDeleteEntry(item.id)}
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
                          aria-label={`Delete ${item.genericName}`}
                          onClick={() => setConfirmDeleteId(item.id)}
                          className="p-1.5 text-slate-400 hover:text-red-700 border border-slate-200 rounded-md hover:border-red-200 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </aside>

      {editingItem && (
        <EditRequestModal
          request={editingItem}
          defaultEditorLabel={staffLabel}
          onClose={() => setEditingItem(null)}
          onSaved={async () => {
            setEditingItem(null);
            await loadTodayEntries();
          }}
        />
      )}
    </div>
  );
}
