import { useMemo, useState } from 'react';
import { buildMonthlyReportChartData } from '../lib/reports.ts';
import type {
  Branch,
  BrandReportRow,
  LabelCountItem,
  SummaryReportRow,
} from '../types.ts';

interface MonthlyReportChartsProps {
  rows: SummaryReportRow[];
  brandRows?: BrandReportRow[];
  branches: Branch[];
  monthLabel: string;
}

type BarMode = 'total' | 'branch';
type ChartDimension = 'drug' | 'brand';

interface ActiveBarRow {
  key: string;
  rank: number;
  title: string;
  subtitle: string;
  requestCount: number;
  sharePercent: number;
  byBranch: LabelCountItem[];
  byReason: LabelCountItem[];
  alternativeAcceptedCount: number;
  alternativeDeclinedCount: number;
  relatedLabel: string;
  relatedItems: { name: string; count: number }[];
}

function getBranchBarColor(branchName: string, index: number): string {
  const lower = branchName.trim().toLowerCase();
  if (lower.includes('awotan')) return 'bg-teal-700';
  if (lower.includes('alapata')) return 'bg-amber-500';
  return index % 2 === 0 ? 'bg-slate-700' : 'bg-slate-400';
}

function getBranchSwatchColor(branchName: string, index: number): string {
  const lower = branchName.trim().toLowerCase();
  if (lower.includes('awotan')) return 'bg-teal-700';
  if (lower.includes('alapata')) return 'bg-amber-500';
  return index % 2 === 0 ? 'bg-slate-700' : 'bg-slate-400';
}

function getReasonBarColor(reason: string): string {
  if (reason === 'Out of stock') return 'bg-rose-600';
  if (reason === 'Brand not available') return 'bg-amber-600';
  return 'bg-teal-700';
}

function formatScaleTicks(maxVal: number): number[] {
  if (maxVal <= 1) return [0, 1];
  if (maxVal === 2) return [0, 1, 2];
  if (maxVal <= 4) return [0, Math.ceil(maxVal / 2), maxVal];
  const mid = Math.round(maxVal / 2);
  return [0, mid, maxVal];
}

export function MonthlyReportCharts({
  rows,
  brandRows,
  branches,
  monthLabel,
}: MonthlyReportChartsProps) {
  const [chartDimension, setChartDimension] = useState<ChartDimension>('drug');
  const [barMode, setBarMode] = useState<BarMode>('total');
  const [inspectedKey, setInspectedKey] = useState<string | null>(null);

  const chartData = useMemo(
    () =>
      buildMonthlyReportChartData(
        rows,
        branches.map((b) => b.name),
        brandRows
      ),
    [rows, branches, brandRows]
  );

  const branchOrder = useMemo(() => {
    const names = branches.map((b) => b.name);
    for (const item of chartData.branchBreakdown) {
      if (!names.includes(item.label)) {
        names.push(item.label);
      }
    }
    return names;
  }, [branches, chartData.branchBreakdown]);

  if (chartData.topDrugs.length === 0) {
    return null;
  }

  const activeItems: ActiveBarRow[] =
    chartDimension === 'drug'
      ? chartData.topDrugs.map((d) => ({
          key: `drug:${d.groupKey}`,
          rank: d.rank,
          title: d.genericName,
          subtitle: d.spec,
          requestCount: d.requestCount,
          sharePercent: d.sharePercent,
          byBranch: d.byBranch,
          byReason: d.byReason,
          alternativeAcceptedCount: d.alternativeAcceptedCount,
          alternativeDeclinedCount: d.alternativeDeclinedCount,
          relatedLabel: 'Requested brands',
          relatedItems: d.topBrands.map((b) => ({
            name: b.brand,
            count: b.count,
          })),
        }))
      : chartData.topBrands.map((b) => ({
          key: `brand:${b.brandKey}`,
          rank: b.rank,
          title: b.brandName,
          subtitle: b.linkedDrugSummary,
          requestCount: b.requestCount,
          sharePercent: b.sharePercent,
          byBranch: b.byBranch,
          byReason: b.byReason,
          alternativeAcceptedCount: b.alternativeAcceptedCount,
          alternativeDeclinedCount: b.alternativeDeclinedCount,
          relatedLabel: 'Linked drug names',
          relatedItems: b.topDrugs.map((d) => ({
            name: d.label,
            count: d.count,
          })),
        }));

  const maxCount = Math.max(
    chartDimension === 'drug'
      ? chartData.maxTopDrugCount
      : chartData.maxTopBrandCount,
    1
  );
  const scaleTicks = formatScaleTicks(maxCount);

  const activeItem: ActiveBarRow | null =
    activeItems.find((item) => item.key === inspectedKey) ??
    activeItems[0] ??
    null;

  const activeAltTotal = activeItem
    ? activeItem.alternativeAcceptedCount + activeItem.alternativeDeclinedCount
    : 0;
  const activeAltPct =
    activeItem && activeAltTotal > 0
      ? Math.round((activeItem.alternativeAcceptedCount / activeAltTotal) * 100)
      : null;

  // SVG donut geometry for Alternative Accepted Yes vs No
  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  const yesRatio =
    chartData.alternativeBreakdown.totalAnswered > 0
      ? chartData.alternativeBreakdown.yesCount /
        chartData.alternativeBreakdown.totalAnswered
      : 0;
  const yesDash = yesRatio * circumference;

  const activeBranchTotal = chartData.branchBreakdown.reduce(
    (sum, b) => sum + b.count,
    0
  );

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Primary Chart: Top 10 Requested Drugs or Brands Horizontal Bar Chart */}
      <section
        aria-labelledby="top-10-chart-heading"
        className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-6"
      >
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-3 pb-4 border-b border-slate-200">
          <div>
            <h2
              id="top-10-chart-heading"
              className="text-base font-semibold text-slate-900 tracking-tight"
            >
              {chartDimension === 'drug'
                ? 'Top 10 requested drugs'
                : 'Top 10 requested brands'}
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              {chartDimension === 'drug' ? (
                <>
                  Ranked by request count for {monthLabel} · Showing top{' '}
                  <span className="font-mono tabular-nums">
                    {chartData.topDrugs.length}
                  </span>{' '}
                  of{' '}
                  <span className="font-mono tabular-nums">{rows.length}</span>{' '}
                  {rows.length === 1 ? 'spec' : 'specs'}
                </>
              ) : (
                <>
                  Ranked by request count for {monthLabel} · Showing top{' '}
                  <span className="font-mono tabular-nums">
                    {chartData.topBrands.length}
                  </span>{' '}
                  of{' '}
                  <span className="font-mono tabular-nums">
                    {chartData.totalBrandCount}
                  </span>{' '}
                  {chartData.totalBrandCount === 1 ? 'brand' : 'brands'}
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div
              role="group"
              aria-label="Chart subject filter"
              className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
            >
              <button
                type="button"
                onClick={() => {
                  setChartDimension('drug');
                  setInspectedKey(null);
                }}
                aria-pressed={chartDimension === 'drug'}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  chartDimension === 'drug'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Drug name
              </button>
              <button
                type="button"
                onClick={() => {
                  setChartDimension('brand');
                  setInspectedKey(null);
                }}
                aria-pressed={chartDimension === 'brand'}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  chartDimension === 'brand'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Brand
              </button>
            </div>

            <div
              role="group"
              aria-label="Bar chart display mode"
              className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
            >
              <button
                type="button"
                onClick={() => setBarMode('total')}
                aria-pressed={barMode === 'total'}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  barMode === 'total'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Total
              </button>
              <button
                type="button"
                onClick={() => setBarMode('branch')}
                aria-pressed={barMode === 'branch'}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  barMode === 'branch'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                By branch
              </button>
            </div>
          </div>
        </div>

        {activeItems.length === 0 ? (
          <div className="py-12 px-4 text-center">
            <p className="text-sm font-medium text-slate-800">
              No requested brands recorded for {monthLabel}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Requests logged without a specific brand name appear under Drug name.
            </p>
            <button
              type="button"
              onClick={() => {
                setChartDimension('drug');
                setInspectedKey(null);
              }}
              className="mt-4 inline-flex items-center px-3.5 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100 transition-colors whitespace-nowrap"
            >
              Show top 10 drug names
            </button>
          </div>
        ) : (
          <>
            {barMode === 'branch' && branchOrder.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-slate-600">
                {branchOrder.map((branchName, idx) => (
                  <div
                    key={branchName}
                    className="inline-flex items-center gap-1.5"
                  >
                    <span
                      aria-hidden="true"
                      className={`w-2.5 h-2.5 rounded-xs ${getBranchSwatchColor(
                        branchName,
                        idx
                      )}`}
                    />
                    <span>{branchName}</span>
                  </div>
                ))}
              </div>
            )}

            <div
              className="mt-4 space-y-2"
              role="list"
              aria-label={
                chartDimension === 'drug'
                  ? 'Top 10 drugs bar chart'
                  : 'Top 10 brands bar chart'
              }
            >
              {activeItems.map((item) => {
                const isSelected = activeItem?.key === item.key;
                const widthPct = Math.max(
                  (item.requestCount / maxCount) * 100,
                  3
                );

                return (
                  <div key={item.key} role="listitem">
                    <button
                      type="button"
                      onMouseEnter={() => setInspectedKey(item.key)}
                      onFocus={() => setInspectedKey(item.key)}
                      onClick={() => setInspectedKey(item.key)}
                      aria-pressed={isSelected}
                      className={`w-full text-left grid grid-cols-12 items-center gap-3 px-2.5 py-2 rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-teal-700/25 ${
                        isSelected
                          ? 'bg-slate-50 ring-1 ring-slate-200'
                          : 'hover:bg-slate-50/70'
                      }`}
                    >
                      <div className="col-span-5 sm:col-span-4 min-w-0 flex items-baseline gap-2">
                        <span className="text-xs font-mono tabular-nums text-slate-400 w-5 shrink-0 text-right">
                          {item.rank}
                        </span>
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-slate-900 truncate">
                            {item.title}
                          </div>
                          {item.subtitle && (
                            <div className="text-[11px] text-slate-500 truncate">
                              {item.subtitle}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="col-span-5 sm:col-span-6">
                        <div className="relative h-6 w-full bg-slate-100 rounded-md overflow-hidden">
                          {barMode === 'total' ? (
                            <div
                              className={`h-full rounded-md transition-all duration-300 ${
                                isSelected ? 'bg-teal-800' : 'bg-teal-700'
                              }`}
                              style={{ width: `${widthPct}%` }}
                            />
                          ) : (
                            <div
                              className="h-full flex overflow-hidden rounded-md transition-all duration-300"
                              style={{ width: `${widthPct}%` }}
                            >
                              {branchOrder.map((branchName, bIdx) => {
                                const branchCount =
                                  item.byBranch.find(
                                    (b) => b.label === branchName
                                  )?.count ?? 0;
                                if (branchCount <= 0) return null;
                                const segPct =
                                  (branchCount / item.requestCount) * 100;
                                return (
                                  <div
                                    key={branchName}
                                    className={`h-full ${getBranchBarColor(
                                      branchName,
                                      bIdx
                                    )} ${
                                      bIdx > 0 ? 'border-l border-white/40' : ''
                                    }`}
                                    style={{ width: `${segPct}%` }}
                                    title={`${branchName}: ${branchCount}`}
                                  />
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="col-span-2 text-right font-mono tabular-nums whitespace-nowrap">
                        <span className="text-sm font-semibold text-slate-900">
                          {item.requestCount}
                        </span>
                        <span className="hidden sm:inline text-xs text-slate-500 ml-1.5">
                          {item.sharePercent}%
                        </span>
                      </div>
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Scale axis ticks aligned with the bar track column */}
            <div className="mt-2 grid grid-cols-12 gap-3 px-2.5 text-[11px] font-mono tabular-nums text-slate-400">
              <div className="col-span-5 sm:col-span-4 text-right pr-1">
                Requests
              </div>
              <div className="col-span-5 sm:col-span-6 flex items-center justify-between border-t border-slate-200 pt-1">
                {scaleTicks.map((tick, idx) => (
                  <span key={`${tick}-${idx}`}>{tick}</span>
                ))}
              </div>
              <div className="col-span-2 text-right pt-1">
                {chartDimension === 'drug' ? 'Share' : 'Brand share'}
              </div>
            </div>

            {/* Selected / Hovered Inspection Strip */}
            {activeItem && (
              <div className="mt-4 pt-4 border-t border-slate-200 flex flex-col gap-2 text-xs text-slate-700">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <span className="text-slate-500">Selected: </span>
                    <span className="font-semibold text-slate-900">
                      #{activeItem.rank} {activeItem.title}
                    </span>
                    {activeItem.subtitle && (
                      <span className="text-slate-500">
                        {' '}
                        · {activeItem.subtitle}
                      </span>
                    )}
                  </div>
                  <span className="font-mono tabular-nums text-slate-600">
                    {activeItem.requestCount}{' '}
                    {activeItem.requestCount === 1 ? 'request' : 'requests'} (
                    {activeItem.sharePercent}%{' '}
                    {chartDimension === 'drug'
                      ? 'of filtered'
                      : 'of brand requests'}
                    )
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs text-slate-600">
                  <div>
                    <span className="font-medium text-slate-700">
                      By branch:{' '}
                    </span>
                    <span className="font-mono tabular-nums">
                      {activeItem.byBranch
                        .map((b) => `${b.label} ${b.count}`)
                        .join(' · ') || '—'}
                    </span>
                  </div>
                  <div>
                    <span className="font-medium text-slate-700">
                      By reason:{' '}
                    </span>
                    <span>
                      {activeItem.byReason
                        .map((r) => `${r.label} (${r.count})`)
                        .join(' · ') || '—'}
                    </span>
                  </div>
                  <div>
                    <span className="font-medium text-slate-700">
                      Alt. accepted:{' '}
                    </span>
                    <span className="font-mono tabular-nums">
                      {activeAltTotal > 0 && activeAltPct !== null
                        ? `${activeItem.alternativeAcceptedCount}/${activeAltTotal} (${activeAltPct}%)`
                        : '—'}
                    </span>
                  </div>
                </div>

                {activeItem.relatedItems.length > 0 && (
                  <div className="text-xs text-slate-600">
                    <span className="font-medium text-slate-700">
                      {activeItem.relatedLabel}:{' '}
                    </span>
                    <span>
                      {activeItem.relatedItems
                        .map((item) => `${item.name} (${item.count})`)
                        .join(', ')}
                    </span>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </section>

      {/* Secondary Graphs Column */}
      <div className="xl:col-span-5 flex flex-col gap-6">
        {/* Chart 2: Requests by Reason */}
        <section
          aria-labelledby="requests-by-reason-heading"
          className="bg-white border border-slate-200 rounded-xl p-6"
        >
          <div className="pb-4 border-b border-slate-200">
            <h2
              id="requests-by-reason-heading"
              className="text-base font-semibold text-slate-900 tracking-tight"
            >
              Requests by reason
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Breakdown across{' '}
              <span className="font-mono tabular-nums">
                {chartData.totalRequests}
              </span>{' '}
              {chartData.totalRequests === 1 ? 'request' : 'requests'}
            </p>
          </div>

          <div className="mt-4 space-y-4">
            {chartData.reasonBreakdown.map((item) => (
              <div key={item.label} className="space-y-1.5">
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="font-medium text-slate-800">
                    {item.label}
                  </span>
                  <span className="font-mono tabular-nums text-slate-700">
                    <strong className="font-semibold text-slate-900">
                      {item.count}
                    </strong>{' '}
                    <span className="text-slate-500">({item.percent}%)</span>
                  </span>
                </div>
                <div className="h-3 w-full bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${getReasonBarColor(
                      item.label
                    )}`}
                    style={{
                      width: `${
                        item.count > 0 ? Math.max(item.percent, 2) : 0
                      }%`,
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Chart 3: Branch Split & Alternative Acceptance */}
        <section
          aria-labelledby="branch-alt-heading"
          className="bg-white border border-slate-200 rounded-xl p-6"
        >
          <div>
            <h2
              id="branch-alt-heading"
              className="text-base font-semibold text-slate-900 tracking-tight"
            >
              Branch split &amp; alternatives
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Request share by location and patient acceptance of alternatives
            </p>
          </div>

          {/* Branch Split Segmented Bar */}
          <div className="mt-4 pt-4 border-t border-slate-200">
            <div className="flex items-baseline justify-between text-xs mb-2">
              <span className="font-medium text-slate-700">
                Share by branch
              </span>
              <span className="font-mono tabular-nums text-slate-500">
                {activeBranchTotal} total
              </span>
            </div>

            <div className="h-4 w-full bg-slate-100 rounded-md overflow-hidden flex">
              {chartData.branchBreakdown.map((b, idx) => {
                if (b.count <= 0 || activeBranchTotal <= 0) return null;
                const widthPct = (b.count / activeBranchTotal) * 100;
                return (
                  <div
                    key={b.label}
                    className={`h-full transition-all duration-300 ${getBranchBarColor(
                      b.label,
                      idx
                    )} ${idx > 0 ? 'border-l border-white/50' : ''}`}
                    style={{ width: `${widthPct}%` }}
                    title={`${b.label}: ${b.count} (${b.percent}%)`}
                  />
                );
              })}
            </div>

            <div className="mt-3 grid grid-cols-2 gap-3">
              {chartData.branchBreakdown.map((b, idx) => (
                <div
                  key={b.label}
                  className="flex items-center justify-between gap-2 text-xs"
                >
                  <span className="inline-flex items-center gap-1.5 text-slate-700 truncate">
                    <span
                      aria-hidden="true"
                      className={`w-2.5 h-2.5 rounded-xs shrink-0 ${getBranchSwatchColor(
                        b.label,
                        idx
                      )}`}
                    />
                    <span className="truncate">{b.label}</span>
                  </span>
                  <span className="font-mono tabular-nums text-slate-900 font-medium shrink-0">
                    {b.count}{' '}
                    <span className="text-slate-500 font-normal">
                      ({b.percent}%)
                    </span>
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Alternative Acceptance Donut */}
          <div className="mt-5 pt-5 border-t border-slate-200">
            <div className="flex items-baseline justify-between text-xs mb-3">
              <span className="font-medium text-slate-700">
                Alternative accepted
              </span>
              <span className="font-mono tabular-nums text-slate-500">
                {chartData.alternativeBreakdown.totalAnswered} responses
              </span>
            </div>

            {chartData.alternativeBreakdown.totalAnswered === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                No alternative acceptance responses recorded for this filter.
              </p>
            ) : (
              <div className="flex items-center gap-5">
                <div className="relative w-24 h-24 shrink-0">
                  <svg
                    viewBox="0 0 88 88"
                    className="w-24 h-24 -rotate-90"
                    role="img"
                    aria-label={`Alternative accepted ${
                      chartData.alternativeBreakdown.yesPercent ?? 0
                    }% yes, ${
                      chartData.alternativeBreakdown.noPercent ?? 0
                    }% no`}
                  >
                    <circle
                      cx="44"
                      cy="44"
                      r={radius}
                      fill="none"
                      stroke="#e2e8f0"
                      strokeWidth="12"
                    />
                    <circle
                      cx="44"
                      cy="44"
                      r={radius}
                      fill="none"
                      stroke="#0f766e"
                      strokeWidth="12"
                      strokeDasharray={`${yesDash} ${circumference}`}
                      strokeLinecap="butt"
                    />
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center">
                    <span className="text-sm font-semibold font-mono tabular-nums text-slate-900">
                      {chartData.alternativeBreakdown.yesPercent ?? 0}%
                    </span>
                    <span className="text-[10px] text-slate-500">Yes</span>
                  </div>
                </div>

                <div className="flex-1 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-slate-700">
                      <span
                        aria-hidden="true"
                        className="w-2.5 h-2.5 rounded-xs bg-teal-700 shrink-0"
                      />
                      <span>Yes (accepted)</span>
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900">
                      {chartData.alternativeBreakdown.yesCount}{' '}
                      <span className="text-slate-500 font-normal">
                        ({chartData.alternativeBreakdown.yesPercent}%)
                      </span>
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-slate-700">
                      <span
                        aria-hidden="true"
                        className="w-2.5 h-2.5 rounded-xs bg-slate-200 border border-slate-300 shrink-0"
                      />
                      <span>No (declined)</span>
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900">
                      {chartData.alternativeBreakdown.noCount}{' '}
                      <span className="text-slate-500 font-normal">
                        ({chartData.alternativeBreakdown.noPercent}%)
                      </span>
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
