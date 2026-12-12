'use client';

import { useEffect, useMemo, useState } from 'react';
import { Minus, PencilLine, Plus, Undo2, X } from 'lucide-react';
import toast from 'react-hot-toast';
import axios from 'axios';
import { useTranslations } from 'use-intl';
import api from '@/lib/api';
import { Button } from '@/components/ui/button';
import { useFormatCurrency } from '@/hooks/useFormatCurrency';
import { useBusinessFeatures } from '@/hooks/useBusinessFeatures';
import { PAYMENT_METHODS } from '@/lib/payment-methods';
import type { Order, OrderItem } from '@/lib/types';
import type { CorrectionLine } from '@/lib/sale-correction';

interface Props {
  order: Order;
  onClose: () => void;
  onRefunded: () => void;
  /** Correction returns everything still unreturned, then hands those lines back to be sold again. */
  mode?: 'refund' | 'correct';
  onCorrected?: (order: Order, lines: CorrectionLine[]) => void;
}

const NOT_REFUNDABLE = ['cancelled', 'voided', 'void_adjustment', 'refunded'];
const METHOD_LABEL_KEYS = { cash: 'methodCash', card: 'methodCard' } as const;

const isFractional = (item: OrderItem) => Boolean(item.allow_fractional_quantity) || !Number.isInteger(Number(item.quantity));

/** Returns part or all of a paid sale: chosen lines and quantities, approved with a manager PIN. */
export default function RefundModal({ order, onClose, onRefunded, mode = 'refund', onCorrected }: Props) {
  const correcting = mode === 'correct';
  const t = useTranslations('orders');
  const tPos = useTranslations('pos');
  const fmt = useFormatCurrency();
  const { kitchen } = useBusinessFeatures();
  const [refundedQty, setRefundedQty] = useState<Record<number, number>>({});
  const [quantities, setQuantities] = useState<Record<number, number>>({});
  // Prepared food rarely goes back on sale; shelf goods usually do.
  const [restock, setRestock] = useState<Record<number, boolean>>({});
  const [method, setMethod] = useState<string>('cash');
  const [reason, setReason] = useState('');
  const [pin, setPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  const billId = order.bill?.id;
  useEffect(() => {
    if (!billId) return;
    api.get('/refunds', { params: { bill_id: billId, limit: 500 } })
      .then(({ data }) => {
        const totals: Record<number, number> = {};
        for (const row of data.refunds || []) {
          if (row.order_item_id != null && row.quantity != null) {
            totals[row.order_item_id] = (totals[row.order_item_id] || 0) + Number(row.quantity);
          }
        }
        setRefundedQty(totals);
      })
      .catch(() => {});
  }, [billId]);

  const lines = useMemo(() => (order.items || [])
    .filter((item) => !NOT_REFUNDABLE.includes(item.status))
    .map((item) => ({ item, remaining: Number(item.quantity) - (refundedQty[item.id] || 0) }))
    .filter(({ remaining }) => remaining > 1e-9), [order.items, refundedQty]);

  const quantityFor = (item: OrderItem, remaining: number) => (correcting ? remaining : Math.min(quantities[item.id] || 0, remaining));
  const selected = lines
    .map(({ item, remaining }) => ({ item, remaining, quantity: quantityFor(item, remaining) }))
    .filter(({ quantity }) => quantity > 0);
  const refundTotal = selected.reduce(
    (sum, { item, quantity }) => sum + Number(item.total) * quantity / Number(item.quantity), 0,
  );

  const setQuantity = (item: OrderItem, remaining: number, value: number) => {
    const clean = Number.isFinite(value) ? Math.max(0, Math.min(remaining, value)) : 0;
    setQuantities((prev) => ({ ...prev, [item.id]: clean }));
  };

  const handleSubmit = async () => {
    if (!billId || submitting) return;
    if (selected.length === 0) {
      toast.error(t('refundNothingSelected'));
      return;
    }
    if (!/^\d{4,6}$/.test(pin)) {
      toast.error(t('refundPinRequired'));
      return;
    }
    setSubmitting(true);
    try {
      await api.post('/refunds', {
        bill_id: billId,
        method,
        reason: reason.trim() || (correcting ? t('correctReasonDefault') : undefined),
        override_pin: pin,
        items: selected.map(({ item, quantity, remaining }) => ({
          order_item_id: item.id,
          // Omitted on a full return so the backend settles the exact remainder.
          quantity: Math.abs(quantity - remaining) < 1e-9 ? undefined : quantity,
          restock: restock[item.id] ?? !kitchen,
        })),
      }, { headers: { 'Idempotency-Key': idempotencyKey } });
      onRefunded();
      if (correcting) {
        toast.success(t('correctSuccess'));
        onCorrected?.(order, selected.map(({ item, quantity }) => ({ item, quantity })));
      } else {
        toast.success(t('refundSuccess', { amount: fmt(refundTotal) }));
      }
      onClose();
    } catch (error) {
      const status = axios.isAxiosError(error) ? error.response?.status : undefined;
      const message = axios.isAxiosError(error) ? String(error.response?.data?.error || '') : '';
      toast.error(
        status === 403 ? t('refundPinInvalid')
          : status === 429 ? t('refundTooManyAttempts')
            : message.includes('window') ? t('refundWindowExpired')
              : t('refundFailed'),
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 backdrop-blur-sm sm:items-center sm:p-4">
      <div
        className="flex max-h-[95vh] w-full flex-col overflow-hidden rounded-t-3xl bg-card shadow-2xl sm:max-w-2xl sm:rounded-2xl"
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || (e.target as HTMLElement).tagName === 'BUTTON') return;
          e.preventDefault();
          void handleSubmit();
        }}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-5 py-3">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-foreground">
              {t(correcting ? 'correctTitle' : 'refundTitle', { number: order.order_number })}
            </h2>
            <p className="text-xs text-muted-foreground">{t(correcting ? 'correctExplain' : 'refundSelectItems')}</p>
          </div>
          <button onClick={onClose} className="touch-target rounded-full bg-muted text-muted-foreground hover:text-foreground" aria-label={tPos('close')}>
            <X size={16} />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          {lines.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">{t('refundNothingLeft')}</p>
          ) : (
            <div className="divide-y divide-border rounded-xl border border-border">
              {lines.map(({ item, remaining }) => {
                const quantity = quantityFor(item, remaining);
                const fractional = isFractional(item);
                const alreadyReturned = refundedQty[item.id] || 0;
                return (
                  <div key={item.id} className="space-y-2 p-3">
                    <div className="flex items-baseline justify-between gap-3">
                      <p className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">{item.product_name}</p>
                      <span className="shrink-0 text-sm font-bold tabular-nums text-foreground">
                        {fmt(Number(item.total) * quantity / Number(item.quantity))}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="flex-1 text-xs tabular-nums text-muted-foreground">
                        {t('refundSold', { quantity: Number(item.quantity) })}
                        {alreadyReturned > 0 && ` · ${t('refundAlreadyReturned', { quantity: alreadyReturned })}`}
                      </span>
                      {correcting ? (
                        <span className="text-base font-bold tabular-nums text-foreground">× {quantity}</span>
                      ) : fractional ? (
                        <input
                          type="number"
                          inputMode="decimal"
                          min={0}
                          max={remaining}
                          step={0.001}
                          value={quantity || ''}
                          placeholder="0"
                          onChange={(e) => setQuantity(item, remaining, Number(e.target.value))}
                          aria-label={t('refundQuantity')}
                          className="h-11 w-28 rounded-lg border border-border bg-card px-3 text-end text-base font-bold tabular-nums outline-none focus:ring-2 focus:ring-brand"
                        />
                      ) : (
                        <div className="flex items-center rounded-full bg-muted">
                          <button type="button" onClick={() => setQuantity(item, remaining, quantity - 1)} className="touch-target rounded-full" aria-label={t('refundLess')}>
                            <Minus size={16} />
                          </button>
                          <span className="w-10 text-center text-base font-bold tabular-nums">{quantity}</span>
                          <button type="button" onClick={() => setQuantity(item, remaining, quantity + 1)} className="touch-target rounded-full" aria-label={t('refundMore')}>
                            <Plus size={16} />
                          </button>
                        </div>
                      )}
                      {!correcting && (
                        <button
                          type="button"
                          onClick={() => setQuantity(item, remaining, remaining)}
                          className="h-11 rounded-lg border border-border px-3 text-xs font-semibold text-foreground hover:bg-muted"
                        >
                          {t('refundAll')}
                        </button>
                      )}
                    </div>
                    {quantity > 0 && (
                      <label className="flex items-center gap-2 text-sm text-foreground">
                        <input
                          type="checkbox"
                          className="h-4 w-4 accent-brand"
                          checked={restock[item.id] ?? !kitchen}
                          onChange={(e) => setRestock((prev) => ({ ...prev, [item.id]: e.target.checked }))}
                        />
                        {t('refundRestock')}
                      </label>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="text-sm font-medium text-foreground">{t('refundMethod')}</label>
              <div className="flex gap-2">
                {PAYMENT_METHODS.map(({ key, icon: Icon }) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setMethod(key)}
                    className={`touch-target flex-1 gap-2 rounded-xl border px-3 text-sm font-semibold transition-colors ${
                      method === key ? 'border-brand bg-brand text-white' : 'border-border bg-muted text-foreground hover:border-brand'
                    }`}
                  >
                    <Icon size={15} />
                    {tPos(METHOD_LABEL_KEYS[key])}
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-1">
              <label htmlFor="refund-pin" className="text-sm font-medium text-foreground">{t('refundPin')}</label>
              <input
                id="refund-pin"
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="••••"
                className="h-11 w-full rounded-xl border border-border bg-card px-3 text-center text-lg tracking-[0.4em] outline-none focus:ring-2 focus:ring-brand"
              />
            </div>
          </div>
          <input
            type="text"
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
            placeholder={correcting ? t('correctReasonDefault') : t('refundReasonPlaceholder')}
            className="h-11 w-full rounded-xl border border-border bg-card px-3 text-sm outline-none focus:ring-2 focus:ring-brand"
          />
        </div>

        <div className="shrink-0 space-y-3 border-t border-border px-5 pb-5 pt-3">
          <div className="flex items-end justify-between gap-3">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('refundTotal')}</span>
            <span className="text-3xl font-black tabular-nums text-foreground">{fmt(refundTotal)}</span>
          </div>
          <Button onClick={handleSubmit} disabled={submitting || selected.length === 0} className="h-14 w-full text-lg font-bold" size="lg">
            {correcting ? <PencilLine size={18} className="me-2" /> : <Undo2 size={18} className="me-2" />}
            {submitting ? t('refundProcessing') : t(correcting ? 'correctConfirm' : 'refundConfirm', { amount: fmt(refundTotal) })}
          </Button>
        </div>
      </div>
    </div>
  );
}
