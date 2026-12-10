'use client';

import { useEffect, useState } from 'react';
import api from '@/lib/api';
import type { ReportDefinition, ReportResult } from '@/hooks/useReportBuilder';

export type TrendGrain = 'hour' | 'day' | 'month';

export interface TrendPoint {
  key: string;
  sales: number;
  bills: number;
}

export interface RankedRow {
  key: string;
  label: string;
  value: number;
  units?: number;
  count?: number;
}

export interface Kpis {
  sales: number;
  bills: number;
  avgTicket: number;
  units: number;
}

export interface SalesOverview {
  current: Kpis;
  previous: Kpis;
  grain: TrendGrain;
  trend: TrendPoint[];
  topProducts: RankedRow[];
  categories: RankedRow[];
  paymentMethods: RankedRow[];
  hours: TrendPoint[];
}

const DAY_MS = 86_400_000;

function parseIso(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function isoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function daysBetween(from: string, to: string): number {
  return Math.round((parseIso(to).getTime() - parseIso(from).getTime()) / DAY_MS) + 1;
}

/** Periodo inmediatamente anterior, de la misma cantidad de días. */
export function previousPeriod(from: string, to: string): { from: string; to: string } {
  const length = daysBetween(from, to);
  const start = parseIso(from);
  return {
    from: isoDate(new Date(start.getFullYear(), start.getMonth(), start.getDate() - length)),
    to: isoDate(new Date(start.getFullYear(), start.getMonth(), start.getDate() - 1)),
  };
}

export function grainFor(from: string, to: string): TrendGrain {
  const length = daysBetween(from, to);
  if (length <= 1) return 'hour';
  return length <= 62 ? 'day' : 'month';
}

function query(def: Omit<ReportDefinition, 'filters'>, signal: AbortSignal): Promise<ReportResult> {
  return api.post('/reports/query', { ...def, filters: [] }, { signal }).then((res) => res.data);
}

/** Rellena los días sin ventas para que el eje de tiempo no salte fechas. */
function fillDays(points: TrendPoint[], from: string, to: string): TrendPoint[] {
  const byKey = new Map(points.map((p) => [p.key, p]));
  const out: TrendPoint[] = [];
  for (let d = parseIso(from); d <= parseIso(to); d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
    const key = isoDate(d);
    out.push(byKey.get(key) ?? { key, sales: 0, bills: 0 });
  }
  return out;
}

function fillHours(points: TrendPoint[]): TrendPoint[] {
  if (points.length === 0) return [];
  const byKey = new Map(points.map((p) => [String(Number(p.key)), p]));
  const hours = points.map((p) => Number(p.key));
  const out: TrendPoint[] = [];
  for (let h = Math.min(...hours); h <= Math.max(...hours); h++) {
    out.push(byKey.get(String(h)) ?? { key: String(h), sales: 0, bills: 0 });
  }
  return out;
}

function toTrend(result: ReportResult, dimension: string): TrendPoint[] {
  return result.rows.map((row) => ({
    key: row.dimensions[dimension]?.key ?? '',
    sales: row.values.gross_sales ?? 0,
    bills: row.values.bill_count ?? 0,
  }));
}

function kpis(totals: ReportResult['totals'], unitsTotals: ReportResult['totals']): Kpis {
  return {
    sales: totals.gross_sales ?? 0,
    bills: totals.bill_count ?? 0,
    avgTicket: totals.avg_ticket ?? 0,
    units: unitsTotals.item_count ?? 0,
  };
}

/** Todas las consultas del resumen salen juntas y se cancelan si cambia el periodo. */
export function useSalesOverview(from: string, to: string) {
  const [data, setData] = useState<SalesOverview | null>(null);
  const [settled, setSettled] = useState<{ key: string; error: string | null } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const requestKey = `${from}|${to}|${reloadKey}`;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const prev = previousPeriod(from, to);
    const grain = grainFor(from, to);
    const totalsDef = { measures: ['gross_sales', 'bill_count', 'avg_ticket'], dimensions: [] };
    const unitsDef = { measures: ['item_count'], dimensions: [] };

    Promise.all([
      query({ ...totalsDef, from, to }, signal),
      query({ ...unitsDef, from, to }, signal),
      query({ ...totalsDef, from: prev.from, to: prev.to }, signal),
      query({ ...unitsDef, from: prev.from, to: prev.to }, signal),
      query({ measures: ['gross_sales', 'bill_count'], dimensions: [grain], from, to, sort: { key: grain, direction: 'asc' } }, signal),
      query({
        measures: ['subtotal', 'item_count'], dimensions: ['product'], from, to,
        sort: { key: 'subtotal', direction: 'desc' }, limit: 10,
      }, signal),
      query({
        measures: ['subtotal'], dimensions: ['category'], from, to,
        sort: { key: 'subtotal', direction: 'desc' },
      }, signal),
      grain === 'hour'
        ? Promise.resolve(null)
        : query({ measures: ['gross_sales', 'bill_count'], dimensions: ['hour'], from, to, sort: { key: 'hour', direction: 'asc' } }, signal),
      api.get('/reports/financial-summary', { params: { start_date: from, end_date: to }, signal })
        .then((res) => res.data.financialSummary?.paymentMethods ?? []),
    ])
      .then(([cur, curUnits, prevTotals, prevUnits, trend, products, categories, hours, methods]) => {
        const trendPoints = toTrend(trend, grain);
        setData({
          current: kpis(cur.totals, curUnits.totals),
          previous: kpis(prevTotals.totals, prevUnits.totals),
          grain,
          trend: grain === 'day' ? fillDays(trendPoints, from, to) : grain === 'hour' ? fillHours(trendPoints) : trendPoints,
          topProducts: products.rows.map((row) => ({
            key: row.dimensions.product?.key ?? '',
            label: row.dimensions.product?.label || '—',
            value: row.values.subtotal ?? 0,
            units: row.values.item_count ?? 0,
          })),
          categories: categories.rows.map((row) => ({
            key: row.dimensions.category?.key ?? '',
            label: row.dimensions.category?.label || '',
            value: row.values.subtotal ?? 0,
          })),
          paymentMethods: (methods as { method: string; count: number; total: number }[])
            .map((m) => ({ key: m.method, label: m.method, value: Number(m.total) || 0, count: Number(m.count) || 0 }))
            .sort((a, b) => b.value - a.value),
          hours: hours ? fillHours(toTrend(hours, 'hour')) : [],
        });
        setSettled({ key: requestKey, error: null });
      })
      .catch((err) => {
        if (signal.aborted) return;
        setSettled({ key: requestKey, error: err?.response?.data?.error ?? err?.message ?? 'Error' });
      });
    return () => controller.abort();
  }, [from, to, requestKey]);

  const current = settled?.key === requestKey;
  return {
    data,
    loading: !current,
    error: current ? settled.error : null,
    reload: () => setReloadKey((k) => k + 1),
  };
}
