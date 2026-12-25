import { Download, FileSpreadsheet } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { apiDownloadCsv, apiFetch } from '../lib/api.ts';
import { getLagosMonthBounds, getLagosMonthString } from '../lib/time.ts';
import {
  REQUEST_REASONS,
  type Branch,
  type BrandReportRow,
  type SummaryReportRow,
} from '../types.ts';
import { MonthlyReportCharts } from './MonthlyReportCharts.tsx';

interface ReportsViewProps {
  branches: Branch[];
  activeBranch: Branch;
}

function getPreviousLagosMonthString(): string {
  const current = getLagosMonthString();
  const [y, m] = current.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 2, 15));
  const py = d.getUTCFullYear();
  const pm = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${py}-${pm}`;
}

export function ReportsView({ branches, activeBranch }: ReportsViewProps) {
  const [month, setMonth] = useState<string>(() => getLagosMonthString());
  const [branchId, setBranchId] = useState<string>('all');
  const [reason, setReason] = useState<string>('all');

  const [rows, setRows] = useState<SummaryReportRow[]>([]);
  const [brandRows, setBrandRows] = useState<BrandReportRow[]>([]);
  const [totalRequests, setTotalRequests] = useState(0);
  const [uniqueDrugs, setUniqueDrugs] = useState(0);
  const [totalQuantity, setTotalQuantity] = useState(0);
  const [entriesWithoutQuantity, setEntriesWithoutQuantity] = useState(0);
  const [alternativeAcceptedCount, setAlternativeAcceptedCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<'summary' | 'raw' | null>(null);

  const monthMeta = getLagosMonthBounds(month);

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ month, branchId, reason });
      const data = await apiFetch<{
        rows: SummaryReportRow[];
        brandRows?: BrandReportRow[];
        totalRequests: number;
        uniqueDrugs: number;
        totalQuantity: number;
        entriesWithoutQuantity: number;
        brandRequestCount: number;
        alternativeAcceptedCount: number;
      }>(`/api/reports/monthly?${params.toString()}`);
      setRows(data.rows);
      setBrandRows(data.brandRows ?? []);
      setTotalRequests(data.totalRequests);
      setUniqueDrugs(data.uniqueDrugs);
      setTotalQuantity(data.totalQuantity);
      setEntriesWithoutQuantity(data.entriesWithoutQuantity);
      setAlternativeAcceptedCount(data.alternativeAcceptedCount);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to load monthly report.'
      );
    } finally {
      setLoading(false);
    }
  }, [month, branchId, reason]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  async function handleExport(kind: 'summary' | 'raw') {
    setDownloading(kind);
    setError(null);
    try {
      const params = new URLSearchParams({ month, branchId, reason });
      const endpoint =
        kind === 'summary'
          ? `/api/reports/export/summary.csv?${params.toString()}`
          : `/api/reports/export/raw.csv?${params.toString()}`;
      const fallback =
        kind === 'summary'
          ? `minarets-summary-${month}.csv`
          : `minarets-raw-requests-${month}.csv`;
      await apiDownloadCsv(endpoint, fallback);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'CSV export failed.');
    } finally {
      setDownloading(null);
    }
  }

  const totalAltAnswered = rows.reduce(
    (sum, r) => sum + r.alternativeAcceptedCount + r.alternativeDeclinedCount,
    0
  );
  const altPct =
    totalAltAnswered > 0
      ? Math.round((alternativeAcceptedCount / totalAltAnswered) * 100)
      : null;

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4 pb-6 border-b border-slate-200">
          <div>
            <h1 className="text-xl font-semibold text-slate-900 tracking-tight">
              Monthly procurement report
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              {monthMeta.label} (Africa/Lagos) · Ranked by number of requests, grouped by generic name, strength, and form.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={downloading !== null}
              onClick={() => handleExport('summary')}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-4 h-4" />
              <span>
                {downloading === 'summary' ? 'Exporting...' : 'Export Summary CSV'}
              </span>
            </button>

            <button
              type="button"
              disabled={downloading !== null}
              onClick={() => handleExport('raw')}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>
                {downloading === 'raw' ? 'Exporting...' : 'Export Raw Entries CSV'}
              </span>
            </button>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label
                htmlFor="report-month"
                className="block text-xs font-medium text-slate-600 mb-1"
              >
                Month
              </label>
              <input
                id="report-month"
                type="month"
                value={month}
                onChange={(e) => {
                  if (e.target.value) setMonth(e.target.value);
                }}
                className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
              />
            </div>

            <div>
              <label
                htmlFor="report-branch"
                className="block text-xs font-medium text-slate-600 mb-1"
              >
                Branch
              </label>
              <select
                id="report-branch"
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
                className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
              >
                <option value="all">Both branches (Awotan + Alapata)</option>
                {branches.map((b) => (
                  <option key={b.id} value={String(b.id)}>
                    {b.name}
                    {b.id === activeBranch.id ? ' (Current)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="report-reason"
                className="block text-xs font-medium text-slate-600 mb-1"
              >
                Reason
              </label>
              <select
                id="report-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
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

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setMonth(getLagosMonthString())}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                month === getLagosMonthString()
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              This month
            </button>
            <button
              type="button"
              onClick={() => setMonth(getPreviousLagosMonthString())}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                month === getPreviousLagosMonthString()
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Last month
            </button>
          </div>
        </div>

        <div className="mt-6 pt-6 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
          <div>
            <p className="text-xs font-medium text-slate-500">
              Total requests (ranking basis)
            </p>
            <p className="mt-1 text-2xl font-semibold font-mono tabular-nums text-slate-900">
              {totalRequests}
            </p>
          </div>

          <div>
            <p className="text-xs font-medium text-slate-500">
              Distinct drug specs
            </p>
            <p className="mt-1 text-2xl font-semibold font-mono tabular-nums text-slate-900">
              {uniqueDrugs}
            </p>
          </div>

          <div>
            <p className="text-xs font-medium text-slate-500">
              Total quantity recorded
            </p>
            <p className="mt-1 text-2xl font-semibold font-mono tabular-nums text-slate-900">
              {totalQuantity}
            </p>
            <p className="mt-0.5 text-xs text-slate-500 font-mono tabular-nums">
              {totalRequests === 0
                ? 'No entries'
                : entriesWithoutQuantity === 0
                  ? 'All entries included quantity'
                  : `${entriesWithoutQuantity} of ${totalRequests} entries had none`}
            </p>
          </div>

          <div>
            <p className="text-xs font-medium text-slate-500">
              Alternatives accepted
            </p>
            <p className="mt-1 text-2xl font-semibold font-mono tabular-nums text-slate-900">
              {totalAltAnswered > 0
                ? `${alternativeAcceptedCount}/${totalAltAnswered}`
                : '—'}
            </p>
            <p className="mt-0.5 text-xs text-slate-500 font-mono tabular-nums">
              {totalAltAnswered > 0 && altPct !== null
                ? `${altPct}% accepted across requests`
                : 'No alternative responses recorded'}
            </p>
          </div>
        </div>
      </section>

      {loading ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          <div className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-3">
            <div className="h-5 w-44 bg-slate-100 rounded animate-pulse" />
            {[1, 2, 3, 4, 5].map((n) => (
              <div key={n} className="h-8 bg-slate-100 rounded-lg animate-pulse" />
            ))}
          </div>
          <div className="xl:col-span-5 flex flex-col gap-6">
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
              <div className="h-5 w-36 bg-slate-100 rounded animate-pulse" />
              {[1, 2, 3].map((n) => (
                <div key={n} className="h-6 bg-slate-100 rounded animate-pulse" />
              ))}
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
              <div className="h-5 w-40 bg-slate-100 rounded animate-pulse" />
              <div className="h-20 bg-slate-100 rounded-lg animate-pulse" />
            </div>
          </div>
        </div>
      ) : rows.length > 0 ? (
        <MonthlyReportCharts
          rows={rows}
          brandRows={brandRows}
          branches={branches}
          monthLabel={monthMeta.label}
        />
      ) : null}

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {error && (
          <div
            role="alert"
            className="m-6 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5"
          >
            {error}
          </div>
        )}

        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-12 bg-slate-100 rounded-lg animate-pulse" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div className="py-14 px-6 text-center">
            <p className="text-sm font-medium text-slate-800">
              No requests recorded for {monthMeta.label}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Select a different month or clear the branch/reason filters.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-600">
                  <th className="py-3 px-4 w-12 text-right">#</th>
                  <th className="py-3 px-4">Generic name, strength &amp; form</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">
                    Requests
                  </th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">
                    Total qty
                  </th>
                  <th className="py-3 px-4">By branch</th>
                  <th className="py-3 px-4">By reason</th>
                  <th className="py-3 px-4">Brands &amp; alt. accepted</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm align-top">
                {rows.map((row, idx) => (
                  <tr
                    key={row.groupKey}
                    className="hover:bg-slate-50/80 transition-colors"
                  >
                    <td className="py-3.5 px-4 text-right font-mono text-xs text-slate-400 tabular-nums">
                      {idx + 1}
                    </td>

                    <td className="py-3.5 px-4">
                      <div className="font-medium text-slate-900">
                        {row.genericName}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-600">
                        {[row.strength || 'No strength', row.dosageForm || 'No form'].join(
                          ' · '
                        )}
                      </div>
                    </td>

                    <td className="py-3.5 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                      {row.requestCount}
                    </td>

                    <td className="py-3.5 px-4 text-right whitespace-nowrap">
                      <div className="font-mono text-slate-800 tabular-nums">
                        {row.totalQuantity > 0 ? row.totalQuantity : '—'}
                      </div>
                      {row.entriesWithoutQuantity > 0 && (
                        <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                          {row.entriesWithoutQuantity} had none
                        </div>
                      )}
                    </td>

                    <td className="py-3.5 px-4 text-xs text-slate-700">
                      <ul className="space-y-0.5">
                        {row.byBranch.map((b) => (
                          <li key={b.label} className="whitespace-nowrap">
                            <span>{b.label}:</span>{' '}
                            <span className="font-mono font-medium tabular-nums">
                              {b.count}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </td>

                    <td className="py-3.5 px-4 text-xs text-slate-700">
                      <ul className="space-y-0.5">
                        {row.byReason.map((r) => (
                          <li key={r.label} className="whitespace-nowrap">
                            <span>{r.label}:</span>{' '}
                            <span className="font-mono font-medium tabular-nums">
                              {r.count}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </td>

                    <td className="py-3.5 px-4 text-xs text-slate-700">
                      {row.byBrand.length === 0 &&
                      row.alternativeAcceptedCount + row.alternativeDeclinedCount === 0 ? (
                        <span className="text-slate-400">—</span>
                      ) : (
                        <div className="space-y-1">
                          {row.byBrand.length > 0 && (
                            <ul className="space-y-0.5">
                              {row.byBrand.map((b) => (
                                <li key={b.brand}>
                                  <span className="font-medium text-slate-800">
                                    {b.brand}
                                  </span>{' '}
                                  <span className="font-mono tabular-nums text-slate-600">
                                    ({b.count})
                                  </span>
                                </li>
                              ))}
                            </ul>
                          )}
                          {row.alternativeAcceptedCount + row.alternativeDeclinedCount > 0 && (
                            <p className="text-[11px] font-mono tabular-nums text-teal-800">
                              Alt accepted: {row.alternativeAcceptedCount}/
                              {row.alternativeAcceptedCount +
                                row.alternativeDeclinedCount}{' '}
                              (
                              {Math.round(
                                (row.alternativeAcceptedCount /
                                  (row.alternativeAcceptedCount +
                                    row.alternativeDeclinedCount)) *
                                  100
                              )}
                              %)
                            </p>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
