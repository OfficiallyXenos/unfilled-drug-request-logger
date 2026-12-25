import { Plus, Search, Upload, X } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import { apiFetch } from '../lib/api.ts';
import { parseBulkDrugNamesInput } from '../lib/reports.ts';
import type { Drug, NafdacBulkMatchItem } from '../types.ts';

export function CatalogAdminView() {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'all' | 'active' | 'inactive' | 'needs_review'>('all');
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<Drug[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [editingDrug, setEditingDrug] = useState<Drug | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [formGeneric, setFormGeneric] = useState('');
  const [formStrength, setFormStrength] = useState('');
  const [formDosageForm, setFormDosageForm] = useState('');
  const [formIngredient, setFormIngredient] = useState('');
  const [formBrands, setFormBrands] = useState('');
  const [formSaving, setFormSaving] = useState(false);

  const [showImport, setShowImport] = useState(false);
  const [csvText, setCsvText] = useState('');
  const [matchingNafdac, setMatchingNafdac] = useState(false);
  const [matchedPreview, setMatchedPreview] = useState<NafdacBulkMatchItem[] | null>(
    null
  );
  const [importing, setImporting] = useState(false);
  const [importSummary, setImportSummary] = useState<string | null>(null);

  const pageSize = 25;

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        q,
        status,
        page: String(page),
        pageSize: String(pageSize),
      });
      const data = await apiFetch<{ items: Drug[]; total: number }>(
        `/api/catalog?${params.toString()}`
      );
      setItems(data.items);
      setTotal(data.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load catalog.');
    } finally {
      setLoading(false);
    }
  }, [q, status, page]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadCatalog();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [loadCatalog]);

  function openAddModal() {
    setEditingDrug(null);
    setFormGeneric('');
    setFormStrength('');
    setFormDosageForm('');
    setFormIngredient('');
    setFormBrands('');
    setShowAddForm(true);
  }

  function openEditModal(drug: Drug) {
    setEditingDrug(drug);
    setFormGeneric(drug.genericName);
    setFormStrength(drug.strength ?? '');
    setFormDosageForm(drug.dosageForm ?? '');
    setFormIngredient(drug.activeIngredient);
    setFormBrands(drug.brands.join(', '));
    setShowAddForm(true);
  }

  async function handleSaveDrug(e: FormEvent) {
    e.preventDefault();
    setFormSaving(true);
    setError(null);
    const brands = formBrands
      .split(/[,;|]/)
      .map((b) => b.trim())
      .filter(Boolean);

    try {
      if (editingDrug) {
        await apiFetch(`/api/catalog/${editingDrug.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            genericName: formGeneric,
            strength: formStrength || null,
            dosageForm: formDosageForm || null,
            activeIngredient: formIngredient,
            brands,
            needsReview: false,
          }),
        });
      } else {
        await apiFetch('/api/catalog', {
          method: 'POST',
          body: JSON.stringify({
            genericName: formGeneric,
            strength: formStrength || null,
            dosageForm: formDosageForm || null,
            activeIngredient: formIngredient,
            brands,
            needsReview: false,
          }),
        });
      }
      setShowAddForm(false);
      await loadCatalog();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save drug.');
    } finally {
      setFormSaving(false);
    }
  }

  async function handleMarkReviewed(drug: Drug) {
    setError(null);
    try {
      await apiFetch(`/api/catalog/${drug.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ needsReview: false }),
      });
      await loadCatalog();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to mark drug reviewed.');
    }
  }

  async function handleToggleActive(drug: Drug) {
    setError(null);
    try {
      await apiFetch(`/api/catalog/${drug.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !drug.active }),
      });
      await loadCatalog();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to update drug status.'
      );
    }
  }

  function handleCsvFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCsvText(reader.result);
        setMatchedPreview(null);
      }
    };
    reader.readAsText(file);
  }

  async function handleImportCsv(e: FormEvent) {
    e.preventDefault();
    setImportSummary(null);
    setError(null);

    const parsed = parseBulkDrugNamesInput(csvText);

    if (parsed.mode === 'structured_csv') {
      if (parsed.rows.length === 0) {
        setError('No valid rows found in CSV.');
        return;
      }
      setImporting(true);
      try {
        const res = await apiFetch<{
          summary: { inserted: number; updated: number; skipped: number };
        }>('/api/catalog/import', {
          method: 'POST',
          body: JSON.stringify({ csvText }),
        });
        setImportSummary(
          `Imported ${res.summary.inserted} new drugs, updated ${res.summary.updated}, skipped ${res.summary.skipped}.`
        );
        setCsvText('');
        setShowImport(false);
        await loadCatalog();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'CSV import failed.');
      } finally {
        setImporting(false);
      }
      return;
    }

    if (parsed.names.length === 0) {
      setError('Enter or upload at least one drug or brand name.');
      return;
    }

    setMatchingNafdac(true);
    try {
      const allMatched: NafdacBulkMatchItem[] = [];
      const chunkSize = 50;
      for (let i = 0; i < parsed.names.length; i += chunkSize) {
        const chunk = parsed.names.slice(i, i + chunkSize);
        const res = await apiFetch<{ items: NafdacBulkMatchItem[] }>(
          '/api/catalog/match-nafdac',
          {
            method: 'POST',
            body: JSON.stringify({ names: chunk }),
          }
        );
        allMatched.push(...res.items);
      }
      setMatchedPreview(allMatched);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to match drug names against NAFDAC Greenbook.'
      );
    } finally {
      setMatchingNafdac(false);
    }
  }

  function updatePreviewField(
    index: number,
    field: 'genericName' | 'activeIngredient',
    value: string
  ) {
    setMatchedPreview((prev) => {
      if (!prev) return prev;
      return prev.map((item, idx) =>
        idx === index ? { ...item, [field]: value } : item
      );
    });
  }

  function removePreviewRow(index: number) {
    setMatchedPreview((prev) => {
      if (!prev) return prev;
      const next = prev.filter((_, idx) => idx !== index);
      return next.length > 0 ? next : null;
    });
  }

  async function handleSaveMatchedPreview() {
    if (!matchedPreview || matchedPreview.length === 0) return;
    setImporting(true);
    setError(null);
    setImportSummary(null);

    const sanitized = matchedPreview
      .map((item) => ({
        ...item,
        genericName: item.genericName.trim() || item.uploadedName.trim(),
        activeIngredient:
          item.activeIngredient.trim() ||
          item.genericName.trim() ||
          item.uploadedName.trim(),
      }))
      .filter((item) => item.genericName.length > 0);

    try {
      let inserted = 0;
      let updated = 0;
      let skipped = 0;
      let matchedCount = 0;
      let fallbackCount = 0;

      const chunkSize = 100;
      for (let i = 0; i < sanitized.length; i += chunkSize) {
        const chunk = sanitized.slice(i, i + chunkSize);
        const res = await apiFetch<{
          summary: {
            inserted: number;
            updated: number;
            skipped: number;
            matchedCount: number;
            fallbackCount: number;
          };
        }>('/api/catalog/import-matched', {
          method: 'POST',
          body: JSON.stringify({ items: chunk }),
        });
        inserted += res.summary.inserted;
        updated += res.summary.updated;
        skipped += res.summary.skipped;
        matchedCount += res.summary.matchedCount;
        fallbackCount += res.summary.fallbackCount;
      }

      setImportSummary(
        `Saved ${inserted + updated} drugs (${inserted} added, ${updated} updated${
          skipped > 0 ? `, ${skipped} unchanged` : ''
        }) · ${matchedCount} matched in NAFDAC Greenbook, ${fallbackCount} saved using uploaded name as generic & brand.`
      );
      setCsvText('');
      setMatchedPreview(null);
      setShowImport(false);
      await loadCatalog();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to save matched drugs into catalog.'
      );
    } finally {
      setImporting(false);
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-5 border-b border-slate-200">
          <div>
            <h1 className="text-xl font-semibold text-slate-900 tracking-tight">
              Drug catalog
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Seeded from NAFDAC Greenbook (Drugs category). Add local brands, bulk upload drugs, or deactivate entries.
            </p>
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-500">
            {total} entries
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="mt-4 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5"
          >
            {error}
          </div>
        )}

        {importSummary && (
          <div
            role="status"
            className="mt-4 text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3.5 py-2.5"
          >
            {importSummary}
          </div>
        )}

        <>
            <div className="mt-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={q}
                    onChange={(e) => {
                      setQ(e.target.value);
                      setPage(1);
                    }}
                    placeholder="Search generic, ingredient, or brand..."
                    className="pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700 w-64"
                  />
                </div>

                <select
                  aria-label="Filter catalog status"
                  value={status}
                  onChange={(e) => {
                    setStatus(
                      e.target.value as
                        | 'all'
                        | 'active'
                        | 'inactive'
                        | 'needs_review'
                    );
                    setPage(1);
                  }}
                  className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                >
                  <option value="all">All entries</option>
                  <option value="needs_review">Flagged for review</option>
                  <option value="active">Active only</option>
                  <option value="inactive">Deactivated only</option>
                </select>
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setShowImport((v) => !v);
                    setMatchedPreview(null);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <Upload className="w-4 h-4" />
                  <span>Bulk Upload</span>
                </button>
                <button
                  type="button"
                  onClick={openAddModal}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Drug</span>
                </button>
              </div>
            </div>

            {showImport && (
              <div className="mt-5 p-5 bg-slate-50 border border-slate-200 rounded-lg space-y-4">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">
                      Bulk upload drug or brand names
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-600">
                      Upload a <span className="font-mono">.txt</span> or{' '}
                      <span className="font-mono">.csv</span> file or paste one drug/brand name per line. Each entry is automatically matched against the NAFDAC Greenbook for its generic name and active ingredient; if not found, the uploaded name is used as both the generic and brand name.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setShowImport(false);
                      setMatchedPreview(null);
                    }}
                    aria-label="Close bulk upload"
                    className="p-1 text-slate-400 hover:text-slate-700 shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {matchedPreview === null ? (
                  <form onSubmit={handleImportCsv} className="space-y-3">
                    <div>
                      <input
                        type="file"
                        accept=".csv,.txt,text/plain,text/csv"
                        onChange={handleCsvFileUpload}
                        className="block text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-slate-300 file:text-xs file:font-medium file:bg-white file:text-slate-700 hover:file:bg-slate-50"
                      />
                    </div>

                    <textarea
                      rows={5}
                      required
                      value={csvText}
                      onChange={(e) => setCsvText(e.target.value)}
                      placeholder={`Augmentin 625mg\nLonart DS\nPanadol Extra\nZinnat 500mg\nWellman Original`}
                      className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                    />

                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowImport(false)}
                        className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 whitespace-nowrap"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={matchingNafdac || importing}
                        className="px-4 py-1.5 text-xs font-semibold text-white bg-teal-700 rounded-md hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap"
                      >
                        {matchingNafdac
                          ? 'Matching with NAFDAC Greenbook...'
                          : importing
                            ? 'Importing...'
                            : 'Match with NAFDAC Greenbook'}
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700">
                      <div className="font-mono tabular-nums">
                        <span className="font-semibold text-emerald-700">
                          {matchedPreview.filter((i) => i.matched).length} matched in NAFDAC Greenbook
                        </span>
                        <span className="mx-2 text-slate-400">·</span>
                        <span className="font-semibold text-amber-700">
                          {matchedPreview.filter((i) => !i.matched).length} not found (using uploaded name as generic & brand)
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setMatchedPreview(null)}
                        className="text-xs font-medium text-slate-600 hover:text-slate-900 underline"
                      >
                        Edit uploaded list
                      </button>
                    </div>

                    <div className="max-h-80 overflow-auto bg-white border border-slate-200 rounded-lg">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                            <th className="py-2 px-3">Uploaded name</th>
                            <th className="py-2 px-3">Generic name</th>
                            <th className="py-2 px-3">Active ingredient</th>
                            <th className="py-2 px-3 whitespace-nowrap">Strength / Form</th>
                            <th className="py-2 px-3 whitespace-nowrap">Match</th>
                            <th className="py-2 px-2 w-8" aria-label="Remove" />
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-xs">
                          {matchedPreview.map((item, idx) => (
                            <tr key={`${item.uploadedName}-${idx}`}>
                              <td className="py-2 px-3 align-top">
                                <div className="font-medium text-slate-900">
                                  {item.uploadedName}
                                </div>
                                {item.matched && item.matchedBrandName ? (
                                  <div className="text-[11px] text-slate-500">
                                    Greenbook: {item.matchedBrandName}
                                    {item.nafdacRegNo ? ` · ${item.nafdacRegNo}` : ''}
                                  </div>
                                ) : (
                                  <div className="text-[11px] text-slate-500">
                                    Brand: {item.matchedBrandName || item.uploadedName}
                                  </div>
                                )}
                              </td>
                              <td className="py-2 px-3 align-top">
                                <input
                                  type="text"
                                  value={item.genericName}
                                  onChange={(e) =>
                                    updatePreviewField(idx, 'genericName', e.target.value)
                                  }
                                  aria-label={`Generic name for ${item.uploadedName}`}
                                  className="w-full min-w-36 px-2 py-1 text-xs border border-slate-200 rounded bg-white text-slate-900 focus:outline-none focus:border-teal-700"
                                />
                              </td>
                              <td className="py-2 px-3 align-top">
                                <input
                                  type="text"
                                  value={item.activeIngredient}
                                  onChange={(e) =>
                                    updatePreviewField(
                                      idx,
                                      'activeIngredient',
                                      e.target.value
                                    )
                                  }
                                  aria-label={`Active ingredient for ${item.uploadedName}`}
                                  className="w-full min-w-36 px-2 py-1 text-xs border border-slate-200 rounded bg-white text-slate-900 focus:outline-none focus:border-teal-700"
                                />
                              </td>
                              <td className="py-2 px-3 align-top text-slate-600 whitespace-nowrap">
                                {[item.strength, item.dosageForm]
                                  .filter(Boolean)
                                  .join(' · ') || '—'}
                              </td>
                              <td className="py-2 px-3 align-top whitespace-nowrap font-medium">
                                {item.matched ? (
                                  <span className="text-emerald-700">
                                    NAFDAC Greenbook
                                  </span>
                                ) : (
                                  <span className="text-amber-700">
                                    Not found (fallback)
                                  </span>
                                )}
                              </td>
                              <td className="py-2 px-2 align-top text-right">
                                <button
                                  type="button"
                                  onClick={() => removePreviewRow(idx)}
                                  aria-label={`Remove ${item.uploadedName}`}
                                  className="p-1 text-slate-400 hover:text-red-600"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setMatchedPreview(null)}
                        className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 whitespace-nowrap"
                      >
                        Back
                      </button>
                      <button
                        type="button"
                        disabled={importing}
                        onClick={handleSaveMatchedPreview}
                        className="px-4 py-1.5 text-xs font-semibold text-white bg-teal-700 rounded-md hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap"
                      >
                        {importing
                          ? 'Saving to Catalog...'
                          : `Save ${matchedPreview.length} ${
                              matchedPreview.length === 1 ? 'Drug' : 'Drugs'
                            } to Catalog`}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="mt-5 overflow-x-auto border border-slate-200 rounded-lg">
              {loading ? (
                <div className="p-6 space-y-2.5">
                  {[1, 2, 3, 4].map((n) => (
                    <div key={n} className="h-10 bg-slate-100 rounded animate-pulse" />
                  ))}
                </div>
              ) : items.length === 0 ? (
                <div className="py-12 text-center text-sm text-slate-500">
                  No catalog entries match your search.
                </div>
              ) : (
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                      <th className="py-2.5 px-4">Generic name</th>
                      <th className="py-2.5 px-4">Strength &amp; form</th>
                      <th className="py-2.5 px-4">Known brands</th>
                      <th className="py-2.5 px-4 whitespace-nowrap">Status</th>
                      <th className="py-2.5 px-4 text-right whitespace-nowrap">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {items.map((drug) => (
                      <tr key={drug.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-slate-900">
                            {drug.genericName}
                          </div>
                          {drug.activeIngredient &&
                            drug.activeIngredient !== drug.genericName && (
                              <div className="text-xs text-slate-500">
                                {drug.activeIngredient}
                              </div>
                            )}
                        </td>
                        <td className="py-2.5 px-4 text-xs text-slate-600">
                          {[drug.strength, drug.dosageForm].filter(Boolean).join(' · ') || '—'}
                        </td>
                        <td className="py-2.5 px-4 text-xs text-slate-600 max-w-md">
                          {drug.brands.length > 0
                            ? `${drug.brands.slice(0, 5).join(', ')}${
                                drug.brands.length > 5
                                  ? ` (+${drug.brands.length - 5})`
                                  : ''
                              }`
                            : '—'}
                        </td>
                        <td className="py-2.5 px-4 text-xs font-medium whitespace-nowrap">
                          <div className="flex flex-col gap-0.5">
                            {drug.active ? (
                              <span className="text-emerald-700">Active</span>
                            ) : (
                              <span className="text-slate-400">Inactive</span>
                            )}
                            {drug.needsReview && (
                              <span className="text-amber-700">Needs review</span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            {drug.needsReview && (
                              <button
                                type="button"
                                onClick={() => handleMarkReviewed(drug)}
                                className="px-2.5 py-1 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded hover:bg-amber-100"
                              >
                                Approve
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openEditModal(drug)}
                              className="px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-200 rounded hover:border-teal-300 hover:text-teal-700"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleActive(drug)}
                              className="px-2.5 py-1 text-xs font-medium text-slate-600 border border-slate-200 rounded hover:bg-slate-100"
                            >
                              {drug.active ? 'Deactivate' : 'Reactivate'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {totalPages > 1 && (
              <div className="mt-4 flex items-center justify-between text-xs text-slate-600">
                <span className="font-mono tabular-nums">
                  Page {page} of {totalPages} · {total} entries
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="px-3 py-1.5 border border-slate-200 rounded-md bg-white hover:bg-slate-50 disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="px-3 py-1.5 border border-slate-200 rounded-md bg-white hover:bg-slate-50 disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </>
      </div>

      {showAddForm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 px-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h2 className="text-base font-semibold text-slate-900">
                {editingDrug ? 'Edit catalog drug' : 'Add drug to catalog'}
              </h2>
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveDrug} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Generic name <span className="text-red-600">*</span>
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  value={formGeneric}
                  onChange={(e) => setFormGeneric(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Strength
                  </label>
                  <input
                    type="text"
                    value={formStrength}
                    onChange={(e) => setFormStrength(e.target.value)}
                    placeholder="e.g. 500 mg"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Dosage form
                  </label>
                  <input
                    type="text"
                    value={formDosageForm}
                    onChange={(e) => setFormDosageForm(e.target.value)}
                    placeholder="e.g. Tablet"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Active ingredient
                </label>
                <input
                  type="text"
                  value={formIngredient}
                  onChange={(e) => setFormIngredient(e.target.value)}
                  placeholder="Defaults to generic name"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Known brand aliases (comma-separated)
                </label>
                <textarea
                  rows={2}
                  value={formBrands}
                  onChange={(e) => setFormBrands(e.target.value)}
                  placeholder="e.g. Panadol, Emzor Paracetamol"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={formSaving}
                  className="px-4 py-2 text-sm font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 disabled:opacity-50"
                >
                  {formSaving ? 'Saving...' : 'Save Drug'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
