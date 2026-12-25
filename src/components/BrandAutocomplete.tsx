import { Loader2, Search, X } from 'lucide-react';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { apiFetch } from '../lib/api.ts';
import type { BrandSuggestion, Drug } from '../types.ts';

interface BrandAutocompleteProps {
  value: string;
  selectedDrug: Drug | null;
  onChange: (value: string) => void;
  onDrugResolved: (drug: Drug, brandName: string) => void;
  required?: boolean;
  label?: string;
  inputRef?: RefObject<HTMLInputElement | null>;
  placeholder?: string;
}

export function formatBrandSourceLabel(source: BrandSuggestion['source']): string {
  switch (source) {
    case 'nafdac_greenbook':
      return 'NAFDAC Greenbook';
    case 'healthplus_ng':
      return 'HealthPlus NG';
    case 'supermart_ng':
      return 'Supermart NG';
    case 'vitabiotics':
      return 'Vitabiotics';
    case 'emc_uk':
      return 'EMC UK';
    case 'nih_dsld':
      return 'NIH Supplements';
    case 'openfda':
      return 'OpenFDA';
    case 'web_search':
      return 'Web Search';
    default:
      return 'Catalog';
  }
}

export function BrandAutocomplete({
  value,
  selectedDrug,
  onChange,
  onDrugResolved,
  required = false,
  label = 'Brand requested',
  inputRef: externalInputRef,
  placeholder = 'Type requested brand (e.g. Panadol, Wellman, Lonart)...',
}: BrandAutocompleteProps) {
  const inputId = useId();
  const listboxId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const internalInputRef = useRef<HTMLInputElement>(null);
  const resolvedInputRef = externalInputRef ?? internalInputRef;
  const justSelectedRef = useRef<string | null>(null);

  const [suggestions, setSuggestions] = useState<BrandSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [resolveError, setResolveError] = useState<string | null>(null);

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
    const trimmed = value.trim();
    if (justSelectedRef.current && justSelectedRef.current === trimmed) {
      return;
    }
    justSelectedRef.current = null;

    if (trimmed.length < 2) {
      setSuggestions([]);
      setLoading(false);
      setHasSearched(false);
      return;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setSuggestions([]);
      setLoading(false);
      setHasSearched(false);
      return;
    }

    const controller = new AbortController();
    let cancelled = false;
    setLoading(true);
    setHasSearched(false);

    const timer = window.setTimeout(async () => {
      try {
        const data = await apiFetch<{ suggestions: BrandSuggestion[] }>(
          `/api/brands/search?q=${encodeURIComponent(trimmed)}&limit=12`,
          { signal: controller.signal }
        );
        if (!cancelled) {
          setSuggestions(data.suggestions);
          setActiveIndex(data.suggestions.length > 0 ? 0 : -1);
          setHasSearched(true);
          setOpen(true);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (!cancelled) {
          setSuggestions([]);
          setHasSearched(true);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }, 240);

    return () => {
      cancelled = true;
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [value]);

  async function selectSuggestion(item: BrandSuggestion) {
    justSelectedRef.current = item.brandName;
    onChange(item.brandName);
    setOpen(false);
    setActiveIndex(-1);
    setResolveError(null);
    setResolving(true);

    try {
      const res = await apiFetch<{ drug: Drug; brandName: string }>(
        '/api/brands/resolve',
        {
          method: 'POST',
          body: JSON.stringify({
            brandName: item.brandName,
            genericName: item.genericName,
            activeIngredient: item.activeIngredient || item.genericName,
            strength: item.strength || undefined,
            dosageForm: item.dosageForm || undefined,
            drugId: item.drugId,
          }),
        }
      );
      onDrugResolved(
        {
          ...res.drug,
          strength: res.drug.strength || item.strength || null,
          dosageForm: res.drug.dosageForm || item.dosageForm || null,
        },
        res.brandName
      );
    } catch (err) {
      setResolveError(
        err instanceof Error
          ? err.message
          : 'Could not auto-fill drug name for this brand.'
      );
    } finally {
      setResolving(false);
    }
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (!open && e.key === 'ArrowDown' && suggestions.length > 0) {
      setOpen(true);
      setActiveIndex(0);
      return;
    }
    if (!open || suggestions.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex(
        (prev) => (prev - 1 + suggestions.length) % suggestions.length
      );
    } else if (
      e.key === 'Enter' &&
      activeIndex >= 0 &&
      activeIndex < suggestions.length
    ) {
      e.preventDefault();
      void selectSuggestion(suggestions[activeIndex]);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  }

  const showDropdown =
    open &&
    value.trim().length >= 2 &&
    (loading || suggestions.length > 0 || hasSearched);

  return (
    <div ref={containerRef} className="relative">
      <label
        htmlFor={inputId}
        className="block text-sm font-medium text-slate-700 mb-1.5"
      >
        {label}{' '}
        {required ? (
          <span className="text-red-600">*</span>
        ) : (
          <span className="text-xs font-normal text-slate-500">(optional)</span>
        )}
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
          maxLength={120}
          value={value}
          onChange={(e) => {
            justSelectedRef.current = null;
            onChange(e.target.value);
            if (e.target.value.trim().length >= 2) {
              setOpen(true);
            } else {
              setOpen(false);
            }
          }}
          onFocus={() => {
            if (value.trim().length >= 2 && (suggestions.length > 0 || loading)) {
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
        {value && (
          <button
            type="button"
            aria-label="Clear requested brand"
            onClick={() => {
              justSelectedRef.current = null;
              onChange('');
              setSuggestions([]);
              setHasSearched(false);
              setOpen(false);
              resolvedInputRef.current?.focus();
            }}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 rounded"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {showDropdown && (
        <ul
          id={listboxId}
          role="listbox"
          className="absolute z-30 mt-1.5 w-full max-h-72 overflow-y-auto bg-white border border-slate-200 rounded-lg shadow-lg divide-y divide-slate-100"
        >
          {loading && (
            <li className="px-3.5 py-2.5 text-xs text-slate-500 flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-700 shrink-0" />
              <span>Searching catalog, NAFDAC Greenbook &amp; online sources...</span>
            </li>
          )}

          {!loading && hasSearched && suggestions.length === 0 && (
            <li className="px-3.5 py-2.5 text-xs text-slate-500">
              No online or catalog matches found for &ldquo;{value.trim()}&rdquo;. Keep typing or leave this exact brand name.
            </li>
          )}

          {suggestions.map((item, idx) => {
            const isHighlighted = idx === activeIndex;
            return (
              <li
                key={`${item.source}-${item.brandName}-${item.genericName}-${idx}`}
                id={`${listboxId}-opt-${idx}`}
                role="option"
                aria-selected={isHighlighted}
                onMouseDown={(e) => {
                  e.preventDefault();
                  void selectSuggestion(item);
                }}
                onMouseEnter={() => setActiveIndex(idx)}
                className={`px-3.5 py-2.5 cursor-pointer transition-colors ${
                  isHighlighted ? 'bg-teal-50 text-slate-900' : 'hover:bg-slate-50'
                }`}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-sm font-medium text-slate-900">
                    {item.brandName}
                  </span>
                  {(item.strength || item.dosageForm) && (
                    <span className="text-xs font-medium text-teal-800 shrink-0">
                      {[item.strength, item.dosageForm].filter(Boolean).join(' · ')}
                    </span>
                  )}
                </div>
                <div className="mt-0.5 text-xs text-slate-500 flex flex-wrap items-center gap-x-1.5">
                  <span className="text-slate-700">
                    {item.activeIngredient || item.genericName}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="text-teal-700">
                    {formatBrandSourceLabel(item.source)}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {resolving && (
        <p className="mt-1 text-xs text-teal-700">Filling matching drug name...</p>
      )}
      {resolveError && (
        <p className="mt-1 text-xs text-red-700">{resolveError}</p>
      )}

      {selectedDrug && selectedDrug.brands.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-slate-500 mr-1">Known brands:</span>
          {selectedDrug.brands.slice(0, 5).map((brand) => (
            <button
              key={brand}
              type="button"
              onClick={() => {
                justSelectedRef.current = brand;
                onChange(brand);
                setOpen(false);
              }}
              className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors"
            >
              {brand}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
