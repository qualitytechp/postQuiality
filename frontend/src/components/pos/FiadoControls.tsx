'use client';

import { useEffect, useState } from 'react';
import { HandCoins } from 'lucide-react';
import { useTranslations } from 'use-intl';
import api from '@/lib/api';
import { useFormatCurrency } from '@/hooks/useFormatCurrency';

export interface CustomerCredit {
  credit_limit: number | null;
  outstanding: number;
  available: number | null;
}

/** What the customer already owes and how much fiado room is left. */
export function useCustomerCredit(customerId: string | number | null | undefined, excludeBillId?: string | number) {
  const key = customerId ? `${customerId}:${excludeBillId ?? ''}` : null;
  const [loaded, setLoaded] = useState<{ key: string; credit: CustomerCredit } | null>(null);

  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    api.get(`/customers/${customerId}/credit`, {
      params: excludeBillId !== undefined ? { exclude_bill: excludeBillId } : undefined,
      signal: controller.signal,
    })
      .then(({ data }) => setLoaded({ key, credit: data }))
      .catch(() => {});
    return () => controller.abort();
  }, [key, customerId, excludeBillId]);

  return loaded && loaded.key === key ? loaded.credit : null;
}

export function isCreditLimitError(error: unknown): boolean {
  return (error as { response?: { data?: { code?: string } } })?.response?.data?.code === 'CREDIT_LIMIT_EXCEEDED';
}

export function creditExceeds(credit: CustomerCredit | null, newDebt: number): boolean {
  return !!credit && credit.available !== null && newDebt > credit.available + 1e-9;
}

/** Hands the whole sale over on credit: clears every payment so nothing is collected now. */
export function FiadoButton({ active, onClick }: { active: boolean; onClick: () => void }) {
  const t = useTranslations('pos');
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`touch-target flex w-full justify-start gap-2 rounded-xl border px-3 text-sm font-semibold transition-colors ${
        active
          ? 'border-amber-500 bg-amber-500 text-white'
          : 'border-dashed border-amber-400 bg-transparent text-amber-700 hover:bg-amber-50 dark:text-amber-400 dark:hover:bg-amber-500/10'
      }`}
    >
      <HandCoins size={15} />
      <span>{t('fiadoButton')}</span>
      <span className="ms-auto text-xs font-normal opacity-80">{t('fiadoHint')}</span>
    </button>
  );
}

/** Debt, limit and what is left, shown wherever a sale may leave money owing. */
export function CreditStatus({ credit, newDebt }: { credit: CustomerCredit | null; newDebt: number }) {
  const t = useTranslations('pos');
  const fmt = useFormatCurrency();
  if (!credit) return null;
  const exceeds = creditExceeds(credit, newDebt);
  return (
    <div className="space-y-0.5 text-xs text-amber-800">
      <p>
        {t('creditOwes', { amount: fmt(credit.outstanding) })}
        {' · '}
        {credit.credit_limit === null
          ? t('creditNoLimit')
          : t('creditAvailable', { amount: fmt(credit.available ?? 0), limit: fmt(credit.credit_limit) })}
      </p>
      {exceeds && <p className="font-semibold text-red-600">{t('creditOverLimit')}</p>}
    </div>
  );
}
