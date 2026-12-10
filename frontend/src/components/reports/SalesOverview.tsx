'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowDownRight, ArrowUpRight, BarChart3, Loader2, Minus, Table2 } from 'lucide-react';
import { useLocale, useTranslations } from 'use-intl';
import { Button } from '@/components/ui/button';
import { useFormatCurrency } from '@/hooks/useFormatCurrency';
import { useAuthStore } from '@/store/auth';
import {
  daysBetween, isoDate, useSalesOverview,
  type RankedRow, type TrendGrain, type TrendPoint,
} from '@/hooks/useSalesOverview';

type PresetKey = 'today' | 'yesterday' | 'last7' | 'month' | 'lastMonth';

const MAX_CATEGORIES = 8;

function presetRange(key: PresetKey): { from: string; to: string } {
  const now = new Date();
  const y = now.getFullYear(), m = now.getMonth(), d = now.getDate();
  switch (key) {
    case 'today': return { from: isoDate(now), to: isoDate(now) };
    case 'yesterday': { const day = isoDate(new Date(y, m, d - 1)); return { from: day, to: day }; }
    case 'last7': return { from: isoDate(new Date(y, m, d - 6)), to: isoDate(now) };
    case 'month': return { from: isoDate(new Date(y, m, 1)), to: isoDate(now) };
    case 'lastMonth': return { from: isoDate(new Date(y, m - 1, 1)), to: isoDate(new Date(y, m, 0)) };
  }
}

function useCompactMoney() {
  const locale = useLocale();
  const currency = useAuthStore((s) => s.currentTenant?.currency) ?? 'USD';
  return useMemo(() => {
    const f = new Intl.NumberFormat(locale, {
      style: 'currency', currency, currencyDisplay: 'narrowSymbol', notation: 'compact', maximumFractionDigits: 1,
    });
    return (n: number) => f.format(n);
  }, [locale, currency]);
}

/** Conteos con separador de miles siempre (2.254), como se escriben en el comercio. */
function useCount() {
  const locale = useLocale();
  return useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: 0, useGrouping: 'always' }), [locale]);
}

function usePointLabel(grain: TrendGrain) {
  const locale = useLocale();
  return useMemo(() => {
    const day = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' });
    const longDay = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' });
    const month = new Intl.DateTimeFormat(locale, { month: 'short', year: 'numeric' });
    const parse = (key: string) => {
      const [y, mo, d] = key.split('-').map(Number);
      return new Date(y, (mo || 1) - 1, d || 1);
    };
    return {
      short: (key: string) => grain === 'hour' ? `${Number(key)}h`
        : grain === 'month' ? month.format(parse(key)) : day.format(parse(key)),
      long: (key: string) => grain === 'hour' ? `${Number(key)}:00 – ${Number(key) + 1}:00`
        : grain === 'month' ? month.format(parse(key)) : longDay.format(parse(key)),
    };
  }, [locale, grain]);
}

/** Cifra principal con su comparación contra el periodo anterior. */
function StatTile({ label, value, current, previous, hero, compare = true }: {
  label: string; value: string; current: number; previous: number; hero?: boolean; compare?: boolean;
}) {
  const tOverview = useTranslations('reports.overview');
  const locale = useLocale();
  let delta: ReactNode = null;
  if (compare && previous > 0) {
    const change = (current - previous) / previous;
    const pct = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0, signDisplay: 'exceptZero' }).format(change);
    const flat = Math.abs(change) < 0.005;
    const up = change > 0;
    const Icon = flat ? Minus : up ? ArrowUpRight : ArrowDownRight;
    const tone = flat ? 'text-muted-foreground' : up ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400';
    delta = (
      <span className={`inline-flex items-center gap-1 text-xs font-medium ${tone}`}>
        <Icon size={14} aria-hidden="true" />
        {pct} <span className="font-normal text-muted-foreground">{tOverview('vsPrevious')}</span>
      </span>
    );
  } else if (compare) {
    delta = <span className="text-xs text-muted-foreground">{tOverview('noPrevious')}</span>;
  }
  return (
    <div className="flex flex-col gap-1 rounded-xl border border-border bg-card p-4">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className={`font-semibold text-foreground ${hero ? 'text-4xl' : 'text-2xl'}`}>{value}</span>
      {delta}
    </div>
  );
}

/** Columnas de una sola serie con cuadrícula fina y detalle al pasar el cursor. */
function ColumnChart({ points, grain, height = 240, ariaLabel }: {
  points: TrendPoint[]; grain: TrendGrain; height?: number; ariaLabel: string;
}) {
  const tOverview = useTranslations('reports.overview');
  const fmt = useFormatCurrency();
  const compact = useCompactMoney();
  const label = usePointLabel(grain);
  const [hover, setHover] = useState<number | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(760);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(280, Math.round(entry.contentRect.width))));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const W = width, H = height, left = 76, right = 8, top = 12, bottom = 28;
  const plotW = W - left - right, plotH = H - top - bottom;
  const maxValue = Math.max(...points.map((p) => p.sales), 0);
  const niceStep = (() => {
    if (maxValue <= 0) return 1;
    const raw = maxValue / 3;
    const pow = 10 ** Math.floor(Math.log10(raw));
    return [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? raw;
  })();
  const yMax = Math.max(niceStep * Math.ceil(maxValue / niceStep), niceStep);
  const ticks = Array.from({ length: Math.round(yMax / niceStep) + 1 }, (_, i) => i * niceStep);
  const band = plotW / Math.max(points.length, 1);
  const barW = Math.min(24, Math.max(2, band - 2));
  const labelEvery = Math.ceil(points.length / Math.floor(plotW / 56));
  const y = (v: number) => top + plotH - (v / yMax) * plotH;

  const hovered = hover !== null ? points[hover] : null;
  const tipLeft = hover !== null ? ((left + band * hover + band / 2) / W) * 100 : 0;

  return (
    <div ref={boxRef} className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={ariaLabel} onMouseLeave={() => setHover(null)}>
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={left} x2={W - right} y1={y(tick)} y2={y(tick)} strokeWidth="1" className="stroke-border" />
            <text x={left - 8} y={y(tick)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-[11px] tabular-nums">
              {compact(tick)}
            </text>
          </g>
        ))}
        {points.map((p, i) => {
          const h = (p.sales / yMax) * plotH;
          const x = left + band * i + (band - barW) / 2;
          const r = Math.min(4, barW / 2, h);
          const base = top + plotH;
          const path = h <= 0 ? '' : `M${x},${base} V${base - h + r} Q${x},${base - h} ${x + r},${base - h} H${x + barW - r} Q${x + barW},${base - h} ${x + barW},${base - h + r} V${base} Z`;
          return (
            <g key={p.key} onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} tabIndex={0}
              aria-label={`${label.long(p.key)}: ${fmt(p.sales)}`} className="outline-none">
              <rect x={left + band * i} y={top} width={band} height={plotH} fill="transparent" />
              {path && <path d={path} className={`fill-brand transition-opacity ${hover !== null && hover !== i ? 'opacity-40' : ''}`} />}
            </g>
          );
        })}
        {points.map((p, i) => (i % labelEvery === 0 ? (
          <text key={`x${p.key}`} x={left + band * i + band / 2} y={H - 8} textAnchor="middle" className="fill-muted-foreground text-[11px]">
            {label.short(p.key)}
          </text>
        ) : null))}
      </svg>
      {hovered && (
        <div
          className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-md"
          style={{ left: `${Math.min(Math.max(tipLeft, 12), 88)}%` }}
        >
          <p className="font-medium text-foreground first-letter:uppercase">{label.long(hovered.key)}</p>
          <p className="text-foreground">{tOverview('sales')}: <span className="font-semibold">{fmt(hovered.sales)}</span></p>
          <p className="text-muted-foreground">{tOverview('billsCount', { count: hovered.bills })}</p>
        </div>
      )}
    </div>
  );
}

function TrendTable({ points, grain }: { points: TrendPoint[]; grain: TrendGrain }) {
  const tOverview = useTranslations('reports.overview');
  const fmt = useFormatCurrency();
  const count = useCount();
  const label = usePointLabel(grain);
  return (
    <div className="max-h-72 overflow-y-auto rounded-lg border border-border">
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-muted text-muted-foreground">
          <tr>
            <th className="px-3 py-2 text-start font-medium">{tOverview('period')}</th>
            <th className="px-3 py-2 text-end font-medium">{tOverview('bills')}</th>
            <th className="px-3 py-2 text-end font-medium">{tOverview('sales')}</th>
          </tr>
        </thead>
        <tbody>
          {points.map((p) => (
            <tr key={p.key} className="border-t border-border">
              <td className="px-3 py-1.5 text-foreground first-letter:uppercase">{label.long(p.key)}</td>
              <td className="px-3 py-1.5 text-end tabular-nums text-foreground">{count.format(p.bills)}</td>
              <td className="px-3 py-1.5 text-end tabular-nums text-foreground">{fmt(p.sales)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Lista ordenada con barra fina proporcional al mayor valor: se lee de un vistazo. */
function RankedList({ title, rows, total, detail }: {
  title: string; rows: RankedRow[]; total: number; detail: (row: RankedRow, share: string) => string;
}) {
  const tOverview = useTranslations('reports.overview');
  const fmt = useFormatCurrency();
  const locale = useLocale();
  const pct = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 });
  const shareLabel = (share: number) => (share > 0 && share < 0.005 ? `<${pct.format(0.01)}` : pct.format(share));
  const max = Math.max(...rows.map((r) => r.value), 0);
  return (
    <section className="rounded-xl border border-border bg-card p-4">
      <h3 className="mb-3 font-semibold text-foreground">{title}</h3>
      {rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">{tOverview('emptyShort')}</p>
      ) : (
        <ol className="flex flex-col gap-3">
          {rows.map((row, i) => (
            <li key={row.key || i} className="flex flex-col gap-1">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 truncate text-foreground" title={row.label}>
                  <span className="me-2 inline-block w-5 text-end tabular-nums text-muted-foreground">{i + 1}</span>
                  {row.label}
                </span>
                <span className="shrink-0 font-semibold tabular-nums text-foreground">{fmt(row.value)}</span>
              </div>
              <div className="flex items-center gap-3 ps-7">
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                  <div className="h-full rounded-full bg-brand" style={{ width: `${max > 0 ? Math.max(2, (row.value / max) * 100) : 0}%` }} />
                </div>
                <span className="w-32 shrink-0 text-end text-xs text-muted-foreground">
                  {detail(row, shareLabel(total > 0 ? row.value / total : 0))}
                </span>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export function SalesOverview() {
  const t = useTranslations('reports');
  const tOverview = useTranslations('reports.overview');
  const tPos = useTranslations('pos');
  const fmt = useFormatCurrency();
  const [range, setRange] = useState(() => presetRange('today'));
  const [showTable, setShowTable] = useState(false);
  const { data, loading, error, reload } = useSalesOverview(range.from, range.to);

  const presets: { key: PresetKey; label: string }[] = [
    { key: 'today', label: t('presetToday') },
    { key: 'yesterday', label: tOverview('presetYesterday') },
    { key: 'last7', label: tOverview('presetLast7') },
    { key: 'month', label: t('presetMonth') },
    { key: 'lastMonth', label: tOverview('presetLastMonth') },
  ];
  const activePreset = presets.find((p) => {
    const r = presetRange(p.key);
    return r.from === range.from && r.to === range.to;
  })?.key;

  const number = useCount();
  const methodLabel = (method: string) =>
    method === 'cash' ? tPos('methodCash') : method === 'card' ? tPos('methodCard') : method;
  const trendTitle = data?.grain === 'hour' ? tOverview('trendByHour')
    : data?.grain === 'month' ? tOverview('trendByMonth') : tOverview('trendByDay');
  const days = daysBetween(range.from, range.to);
  const categoryTotal = data?.categories.reduce((s, r) => s + r.value, 0) ?? 0;
  const namedCategories = (data?.categories ?? []).map((r) => ({ ...r, label: r.label || tOverview('noCategory') }));
  const topCategories = namedCategories.length > MAX_CATEGORIES
    ? [...namedCategories.slice(0, MAX_CATEGORIES - 1), {
      key: '__other', label: tOverview('otherCategories'),
      value: namedCategories.slice(MAX_CATEGORIES - 1).reduce((s, r) => s + r.value, 0),
    }]
    : namedCategories;
  const methodTotal = data?.paymentMethods.reduce((s, r) => s + r.value, 0) ?? 0;
  const empty = data && data.current.bills === 0;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-card p-3">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('period')}>
          {presets.map((p) => (
            <button
              key={p.key}
              type="button"
              aria-pressed={activePreset === p.key}
              onClick={() => setRange(presetRange(p.key))}
              className={`min-h-9 rounded-lg border px-3 text-sm ${
                activePreset === p.key ? 'border-brand bg-brand text-white' : 'border-border bg-background text-foreground hover:border-brand'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="flex items-end gap-2">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t('from')}
            <input
              type="date" value={range.from} max={range.to}
              onChange={(e) => e.target.value && setRange((r) => ({ ...r, from: e.target.value }))}
              className="h-9 rounded-lg border border-border bg-background px-2 text-sm text-foreground outline-none focus:ring-2 focus:ring-brand/30"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t('to')}
            <input
              type="date" value={range.to} min={range.from}
              onChange={(e) => e.target.value && setRange((r) => ({ ...r, to: e.target.value }))}
              className="h-9 rounded-lg border border-border bg-background px-2 text-sm text-foreground outline-none focus:ring-2 focus:ring-brand/30"
            />
          </label>
        </div>
        {loading && (
          <span className="ms-auto flex items-center gap-1.5 self-center text-xs text-muted-foreground">
            <Loader2 size={13} className="animate-spin" />
            {t('calculating')}
          </span>
        )}
      </div>

      {error ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-red-200 bg-red-50 p-8 text-center dark:border-red-900 dark:bg-red-950/30">
          <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
          <Button variant="outline" size="sm" onClick={reload}>{t('retry')}</Button>
        </div>
      ) : !data ? (
        <div className="flex h-64 items-center justify-center text-muted-foreground"><Loader2 className="animate-spin" /></div>
      ) : (
        <div className={`flex flex-col gap-4 transition-opacity ${loading ? 'opacity-50' : ''}`}>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatTile hero label={tOverview('sales')} value={fmt(data.current.sales)} current={data.current.sales} previous={data.previous.sales} compare={!empty} />
            <StatTile label={tOverview('bills')} value={number.format(data.current.bills)} current={data.current.bills} previous={data.previous.bills} compare={!empty} />
            <StatTile label={tOverview('avgTicket')} value={fmt(data.current.avgTicket)} current={data.current.avgTicket} previous={data.previous.avgTicket} compare={!empty} />
            <StatTile label={tOverview('units')} value={number.format(data.current.units)} current={data.current.units} previous={data.previous.units} compare={!empty} />
          </div>

          {empty ? (
            <div className="rounded-xl border border-dashed border-border p-10 text-center">
              <p className="font-medium text-foreground">{tOverview('empty')}</p>
              <p className="mt-1 text-sm text-muted-foreground">{tOverview('emptyHint')}</p>
            </div>
          ) : (
            <>
              <section className="rounded-xl border border-border bg-card p-4">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h3 className="font-semibold text-foreground">{trendTitle}</h3>
                  <Button variant="ghost" size="sm" onClick={() => setShowTable((v) => !v)} className="h-8 text-xs">
                    {showTable ? <BarChart3 size={14} /> : <Table2 size={14} />}
                    {showTable ? tOverview('showChart') : tOverview('showTable')}
                  </Button>
                </div>
                {showTable
                  ? <TrendTable points={data.trend} grain={data.grain} />
                  : <ColumnChart points={data.trend} grain={data.grain} ariaLabel={trendTitle} />}
              </section>

              <div className="grid gap-4 lg:grid-cols-2">
                <RankedList
                  title={tOverview('topProducts')}
                  rows={data.topProducts}
                  total={categoryTotal}
                  detail={(row) => tOverview('unitsShort', { count: number.format(row.units ?? 0) })}
                />
                <RankedList
                  title={tOverview('byCategory')}
                  rows={topCategories}
                  total={categoryTotal}
                  detail={(_, share) => tOverview('shareOfTotal', { percent: share })}
                />
                <RankedList
                  title={tOverview('paymentMethods')}
                  rows={data.paymentMethods.map((r) => ({ ...r, label: methodLabel(r.label) }))}
                  total={methodTotal}
                  detail={(row, share) => `${share} · ${tOverview('billsCount', { count: row.count ?? 0 })}`}
                />
                {days > 1 && data.hours.length > 0 && (
                  <section className="rounded-xl border border-border bg-card p-4">
                    <h3 className="mb-2 font-semibold text-foreground">{tOverview('peakHours')}</h3>
                    <ColumnChart points={data.hours} grain="hour" height={200} ariaLabel={tOverview('peakHours')} />
                  </section>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
