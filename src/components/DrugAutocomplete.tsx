import { Loader2, Plus, Search, X } from 'lucide-react';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { apiFetch, isOfflineError } from '../lib/api.ts';
import {
  mergeCatalogDrugIntoCache,
  searchOfflineCatalog,
} from '../lib/offline-queue.ts';
import {
  COMMON_DOSAGE_FORMS,
  inferStrengthAndFormFromBrands,
} from '../lib/time.ts';
import type { Drug } from '../types.ts';

interface DrugAutocompleteProps {
  selectedDrug: Drug | null;
  onSelect: (drug: Drug | null) => void;
  inputRef?: RefObject<HTMLInputElement | null>;
  placeholder?: string;
}

export function DrugAutocomplete({
  selectedDrug,
  onSelect,
  inputRef: externalInputRef,
  placeholder = 'Type 2+ characters (generic name or active ingredient, e.g. paracetamol, amoxicillin)...',
}: DrugAutocompleteProps) {
  const inputId = useId();
  const listboxId = useId();
  const formDatalistId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const internalInputRef = useRef<HTMLInputElement>(null);
  const resolvedInputRef = externalInputRef ?? internalInputRef;
  const inlineGenericInputRef = useRef<HTMLInputElement>(null);

  const [query, setQuery] = useState(selectedDrug?.genericName ?? '');
  const [results, setResults] = useState<Drug[]>([]);
  const [usingOfflineCatalog, setUsingOfflineCatalog] = useState(false);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const [showInlineAdd, setShowInlineAdd] = useState(false);
  const [inlineGeneric, setInlineGeneric] = useState('');
  const [inlineIngredient, setInlineIngredient] = useState('');
  const [inlineStrength, setInlineStrength] = useState('');
  const [inlineDosageForm, setInlineDosageForm] = useState('');
  const [inlineSaving, setInlineSaving] = useState(false);
  const [inlineError, setInlineError] = useState<string | null>(null);

  useEffect(() => {
    if (selectedDrug) {
      setQuery(selectedDrug.genericName);
    } else if (!open && !showInlineAdd) {
      setQuery('');
    }
  }, [selectedDrug, open, showInlineAdd]);

  useEffect(() => {
    if (showInlineAdd) {
      requestAnimationFrame(() => inlineGenericInputRef.current?.focus());
    }
  }, [showInlineAdd]);

  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (selectedDrug && trimmed === selectedDrug.genericName) {
      setResults([]);
      setUsingOfflineCatalog(false);
      return;
    }
    if (trimmed.length < 2) {
      setResults([]);
      setUsingOfflineCatalog(false);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    let cancelled = false;
    setLoading(true);

    const timer = window.setTimeout(async () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        const offlineHits = searchOfflineCatalog(trimmed, 12);
        if (!cancelled) {
          setResults(offlineHits);
          setUsingOfflineCatalog(true);
          setActiveIndex(offlineHits.length > 0 ? 0 : -1);
          setOpen(true);
          setLoading(false);
        }
        return;
      }

      try {
        const data = await apiFetch<{ drugs: Drug[] }>(
          `/api/drugs/search?q=${encodeURIComponent(trimmed)}&limit=12`,
          { signal: controller.signal }
        );
        if (cancelled) return;

        setResults(data.drugs);
        setUsingOfflineCatalog(false);
        setActiveIndex(data.drugs.length > 0 ? 0 : -1);
        setOpen(true);
        setLoading(false);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (!cancelled) {
          if (isOfflineError(err)) {
            const offlineHits = searchOfflineCatalog(trimmed, 12);
            setResults(offlineHits);
            setUsingOfflineCatalog(true);
            setActiveIndex(offlineHits.length > 0 ? 0 : -1);
            setOpen(true);
          } else {
            setResults([]);
            setUsingOfflineCatalog(false);
          }
          setLoading(false);
        }
      }
    }, 180);

    return () => {
      cancelled = true;
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query, selectedDrug]);

  function selectDrug(drug: Drug) {
    const inferred = inferStrengthAndFormFromBrands(drug.brands ?? []);
    const enriched: Drug = {
      ...drug,
      strength: drug.strength || inferred.strength || null,
      dosageForm: drug.dosageForm || inferred.dosageForm || null,
    };
    onSelect(enriched);
    setQuery(enriched.genericName);
    setOpen(false);
    setShowInlineAdd(false);
    setActiveIndex(-1);
  }

  function openInlineCreator(
    prefillGeneric?: string,
    prefillIngredient?: string,
    prefillStrength?: string,
    prefillForm?: string
  ) {
    setInlineGeneric(prefillGeneric ?? query.trim());
    setInlineIngredient(prefillIngredient ?? '');
    setInlineStrength(prefillStrength ?? '');
    setInlineDosageForm(prefillForm ?? '');
    setInlineError(null);
    setShowInlineAdd(true);
    setOpen(false);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (!open && e.key === 'ArrowDown' && results.length > 0) {
      setOpen(true);
      setActiveIndex(0);
      return;
    }
    if (!open) return;

    const totalSelectable = results.length;
    const totalOptions = totalSelectable + 1;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % totalOptions);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + totalOptions) % totalOptions);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (activeIndex >= 0 && activeIndex < results.length) {
        selectDrug(results[activeIndex]);
      } else if (activeIndex === totalSelectable || totalSelectable === 0) {
        openInlineCreator();
      }
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  }

  function buildPendingOfflineDrug(
    genericName: string,
    activeIngredient: string,
    strength: string,
    dosageForm: string
  ): Drug {
    return {
      id: -Date.now(),
      genericName,
      activeIngredient: activeIngredient || genericName,
      strength: strength || null,
      dosageForm: dosageForm || null,
      brands: [],
      source: 'offline_pending',
      needsReview: true,
      active: true,
    };
  }

  async function handleCreateInlineDrug() {
    const cleanGeneric = inlineGeneric.trim();
    const cleanIngredient = inlineIngredient.trim();
    const cleanStrength = inlineStrength.trim();
    const cleanForm = inlineDosageForm.trim();

    if (cleanGeneric.length < 2) {
      setInlineError('Enter at least 2 characters for the generic name.');
      return;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      selectDrug(
        buildPendingOfflineDrug(
          cleanGeneric,
          cleanIngredient,
          cleanStrength,
          cleanForm
        )
      );
      return;
    }

    setInlineSaving(true);
    setInlineError(null);
    try {
      const res = await apiFetch<{ drug: Drug; created: boolean }>(
        '/api/drugs/inline',
        {
          method: 'POST',
          body: JSON.stringify({
            genericName: cleanGeneric,
            activeIngredient: cleanIngredient || undefined,
            strength: cleanStrength || undefined,
            dosageForm: cleanForm || undefined,
          }),
        }
      );
      mergeCatalogDrugIntoCache(res.drug);
      selectDrug(res.drug);
    } catch (err) {
      if (isOfflineError(err)) {
        selectDrug(
          buildPendingOfflineDrug(
            cleanGeneric,
            cleanIngredient,
            cleanStrength,
            cleanForm
          )
        );
      } else {
        setInlineError(
          err instanceof Error ? err.message : 'Could not add drug to catalog.'
        );
      }
    } finally {
      setInlineSaving(false);
    }
  }

  const showDropdown = open && query.trim().length >= 2;
  const totalSelectable = results.length;

  const hasDistinctIngredient =
    Boolean(selectedDrug?.activeIngredient) &&
    selectedDrug!.activeIngredient.trim().toLowerCase() !==
      selectedDrug!.genericName.trim().toLowerCase();

  return (
    <div ref={containerRef} className="relative">
      <label
        htmlFor={inputId}
        className="block text-sm font-medium text-slate-700 mb-1.5"
      >
        Drug name (generic or active ingredient){' '}
        <span className="text-red-600">*</span>
      </label>

      <div className="relative">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          ref={resolvedInputRef}
          id={inputId}
          type="text"
          role="combobox"
          aria-expanded={showDropdown}
          aria-controls={listboxId}
          aria-activedescendant={
            activeIndex >= 0 ? `${listboxId}-opt-${activeIndex}` : undefined
          }
          aria-autocomplete="list"
          autoComplete="off"
          value={query}
          onChange={(e) => {
            const val = e.target.value;
            setQuery(val);
            if (selectedDrug && val !== selectedDrug.genericName) {
              onSelect(null);
            }
            if (val.trim().length >= 2) {
              setOpen(true);
            } else {
              setOpen(false);
            }
          }}
          onFocus={() => {
            if (query.trim().length >= 2 && !selectedDrug) {
              setOpen(true);
            }
          }}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className="w-full pl-9 pr-14 py-2.5 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
        />
        {loading && (
          <Loader2
            aria-hidden="true"
            className="w-4 h-4 text-teal-700 animate-spin absolute right-8 top-1/2 -translate-y-1/2 pointer-events-none"
          />
        )}
        {query && (
          <button
            type="button"
            aria-label="Clear selected drug"
            onClick={() => {
              setQuery('');
              onSelect(null);
              setResults([]);
              setOpen(false);
              resolvedInputRef.current?.focus();
            }}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 rounded"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {selectedDrug && (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
          <span className="font-medium text-teal-700">
            {selectedDrug.id <= 0 ? 'New offline entry (will sync)' : 'Selected'}
          </span>
          {hasDistinctIngredient && (
            <>
              <span aria-hidden="true">·</span>
              <span>Active ingredient: {selectedDrug.activeIngredient}</span>
            </>
          )}
          {selectedDrug.strength && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-medium text-slate-800">
                {selectedDrug.strength}
              </span>
            </>
          )}
          {selectedDrug.dosageForm && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-medium text-slate-800">
                {selectedDrug.dosageForm}
              </span>
            </>
          )}
          {selectedDrug.needsReview && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-medium text-amber-800">
                Flagged for catalog review
              </span>
            </>
          )}
        </div>
      )}

      {showDropdown && (
        <ul
          id={listboxId}
          role="listbox"
          className="absolute z-30 mt-1.5 w-full max-h-80 overflow-y-auto bg-white border border-slate-200 rounded-lg shadow-lg divide-y divide-slate-100"
        >
          {loading && (
            <li className="px-3.5 py-2.5 text-xs text-slate-500">
              Searching generic names &amp; active ingredients...
            </li>
          )}

          {usingOfflineCatalog && results.length > 0 && (
            <li
              role="presentation"
              className="px-3.5 py-1.5 text-[11px] font-medium text-amber-800 bg-amber-50"
            >
              Offline mode · Showing matches from locally cached catalog
            </li>
          )}

          {!loading && results.length === 0 && (
            <li className="px-3.5 py-2.5 text-xs text-slate-500">
              No matching generic name or active ingredient for &ldquo;
              {query.trim()}&rdquo;.
            </li>
          )}

          {results.map((drug, idx) => {
            const isHighlighted = idx === activeIndex;
            const inferred = inferStrengthAndFormFromBrands(drug.brands ?? []);
            const displayStrength = drug.strength || inferred.strength;
            const displayForm = drug.dosageForm || inferred.dosageForm;
            const showIngredient =
              Boolean(drug.activeIngredient) &&
              drug.activeIngredient.trim().toLowerCase() !==
                drug.genericName.trim().toLowerCase();

            return (
              <li
                key={drug.id}
                id={`${listboxId}-opt-${idx}`}
                role="option"
                aria-selected={isHighlighted}
                onMouseDown={(e) => {
                  e.preventDefault();
                  selectDrug(drug);
                }}
                onMouseEnter={() => setActiveIndex(idx)}
                className={`px-3.5 py-2.5 cursor-pointer transition-colors ${
                  isHighlighted ? 'bg-teal-50 text-slate-900' : 'hover:bg-slate-50'
                }`}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-sm font-medium text-slate-900">
                    {drug.genericName}
                  </span>
                  {(displayStrength || displayForm) && (
                    <span className="text-xs font-medium text-teal-800 shrink-0">
                      {[displayStrength, displayForm].filter(Boolean).join(' · ')}
                    </span>
                  )}
                </div>
                {(showIngredient || drug.needsReview) && (
                  <div className="mt-0.5 text-xs text-slate-500 flex flex-wrap items-center gap-x-2">
                    {showIngredient && (
                      <span>Active ingredient: {drug.activeIngredient}</span>
                    )}
                    {drug.needsReview && (
                      <>
                        {showIngredient && <span aria-hidden="true">·</span>}
                        <span className="text-amber-700 font-medium">
                          Needs review
                        </span>
                      </>
                    )}
                  </div>
                )}
              </li>
            );
          })}

          <li
            id={`${listboxId}-opt-${totalSelectable}`}
            role="option"
            aria-selected={activeIndex === totalSelectable}
            onMouseDown={(e) => {
              e.preventDefault();
              openInlineCreator();
            }}
            onMouseEnter={() => setActiveIndex(totalSelectable)}
            className={`px-3.5 py-2.5 cursor-pointer flex items-center gap-2 text-sm font-medium text-teal-700 ${
              activeIndex === totalSelectable ? 'bg-teal-50' : 'hover:bg-slate-50'
            }`}
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>
              Add &ldquo;{query.trim()}&rdquo; as a new drug (flagged for review)
            </span>
          </li>
        </ul>
      )}

      {!showDropdown && !selectedDrug && !showInlineAdd && (
        <div className="mt-1.5 flex items-center justify-between text-xs text-slate-500">
          <span>
            Autocomplete starts at 2nd character (generic name &amp; active ingredient).
          </span>
          <button
            type="button"
            onClick={() => openInlineCreator()}
            className="text-teal-700 hover:text-teal-800 font-medium whitespace-nowrap shrink-0"
          >
            + Add unlisted drug
          </button>
        </div>
      )}

      {showInlineAdd && (
        <div
          className="mt-3 p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              setShowInlineAdd(false);
              resolvedInputRef.current?.focus();
            } else if (e.key === 'Enter') {
              e.preventDefault();
              e.stopPropagation();
              void handleCreateInlineDrug();
            }
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Add unlisted drug
              </h3>
              <p className="text-xs text-amber-800">
                Entry will be flagged for admin catalog review.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowInlineAdd(false);
                resolvedInputRef.current?.focus();
              }}
              className="text-xs text-slate-500 hover:text-slate-800"
            >
              Cancel
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Generic name <span className="text-red-600">*</span>
              </label>
              <input
                ref={inlineGenericInputRef}
                type="text"
                value={inlineGeneric}
                onChange={(e) => setInlineGeneric(e.target.value)}
                placeholder="e.g. Amoxicillin"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Active ingredient (optional)
              </label>
              <input
                type="text"
                value={inlineIngredient}
                onChange={(e) => setInlineIngredient(e.target.value)}
                placeholder="Defaults to generic name"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Strength (optional)
              </label>
              <input
                type="text"
                value={inlineStrength}
                onChange={(e) => setInlineStrength(e.target.value)}
                placeholder="e.g. 500 mg"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Dosage form (optional)
              </label>
              <input
                type="text"
                list={formDatalistId}
                value={inlineDosageForm}
                onChange={(e) => setInlineDosageForm(e.target.value)}
                placeholder="e.g. Capsule"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
              />
              <datalist id={formDatalistId}>
                {COMMON_DOSAGE_FORMS.map((form) => (
                  <option key={form} value={form} />
                ))}
              </datalist>
            </div>
          </div>

          {inlineError && <p className="text-xs text-red-700">{inlineError}</p>}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setShowInlineAdd(false);
                resolvedInputRef.current?.focus();
              }}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={inlineSaving}
              onClick={handleCreateInlineDrug}
              className="px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 rounded-md hover:bg-teal-800 disabled:opacity-50"
            >
              {inlineSaving ? 'Adding...' : 'Add & Select Drug'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
