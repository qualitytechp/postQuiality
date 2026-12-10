'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'use-intl';
import { CheckCircle2, Printer, UserRound, Search, X } from 'lucide-react';
import CustomerPickerModal from './CustomerPickerModal';
import type { BilledTo } from '@/lib/printer/print-document';

interface Props {
  saleNumber: string | number;
  /** Formatted change to hand back, when the sale returned cash. */
  change: string | null;
  alreadyPrinted: boolean;
  initialBilledTo: BilledTo;
  onPrint: (billedTo?: BilledTo) => Promise<boolean>;
  onClose: () => void;
}

/** Counter-mode receipt prompt shown right after a sale is recorded. */
export default function PostSalePrintModal({ saleNumber, change, alreadyPrinted, initialBilledTo, onPrint, onClose }: Props) {
  const t = useTranslations('pos');
  const [mode, setMode] = useState<'choose' | 'billedTo'>('choose');
  const [name, setName] = useState(initialBilledTo.name);
  const [docNumber, setDocNumber] = useState(initialBilledTo.document ?? '');
  const [printing, setPrinting] = useState(false);
  const [picking, setPicking] = useState(false);

  const lastCharAtRef = useRef(0);
  const printRef = useRef<(billedTo?: BilledTo) => Promise<void>>(async () => {});

  const print = async (billedTo?: BilledTo) => {
    setPrinting(true);
    try {
      if (await onPrint(billedTo)) onClose();
    } finally {
      setPrinting(false);
    }
  };
  useEffect(() => {
    printRef.current = print;
  });

  // Enter prints, but not the Enter a barcode scanner sends after a fast burst of characters.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const now = Date.now();
      if (event.key.length === 1) {
        lastCharAtRef.current = now;
        return;
      }
      if (printing || picking) return;
      if (event.key === 'Escape') onClose();
      const onButton = (event.target as HTMLElement | null)?.tagName === 'BUTTON';
      if (event.key === 'Enter' && mode === 'choose' && !onButton && now - lastCharAtRef.current > 150) {
        event.preventDefault();
        void printRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, printing, picking, mode]);

  if (picking) {
    return (
      <CustomerPickerModal
        title={t('postSalePickCustomer')}
        description={t('postSalePickCustomerHint')}
        onSelect={(customer) => {
          setName(customer.name ?? '');
          setDocNumber(customer.document ?? '');
          setPicking(false);
        }}
        onSkip={() => setPicking(false)}
        onClose={() => setPicking(false)}
      />
    );
  }

  const trimmedName = name.trim();

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-card rounded-2xl w-full max-w-sm p-5" role="dialog" aria-modal="true">
        <div className="flex justify-between items-start mb-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 size={22} className="text-green-600 shrink-0" />
            <h3 className="text-lg font-bold text-foreground">{t('postSaleTitle', { number: saleNumber })}</h3>
          </div>
          <button onClick={onClose} disabled={printing} className="touch-target rounded-full text-gray-400 hover:text-muted-foreground active:bg-muted" aria-label={t('close')}>
            <X size={20} />
          </button>
        </div>

        {change && (
          <div className="mb-4 rounded-xl bg-green-50 dark:bg-green-950/40 border border-green-200 dark:border-green-900 px-4 py-3 text-center">
            <p className="text-xs uppercase tracking-wide text-green-700 dark:text-green-400">{t('postSaleChange')}</p>
            <p className="text-2xl font-bold text-green-700 dark:text-green-400">{change}</p>
          </div>
        )}

        {mode === 'choose' ? (
          <div className="space-y-2">
            {alreadyPrinted && <p className="text-xs text-muted-foreground text-center">{t('postSaleAlreadyPrinted')}</p>}
            <button
              onClick={() => print()}
              disabled={printing}
              className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-brand text-white font-semibold hover:opacity-90 disabled:opacity-60"
            >
              <Printer size={18} />
              {alreadyPrinted ? t('postSalePrintCopy') : t('postSalePrint')}
            </button>
            <button
              onClick={() => setMode('billedTo')}
              disabled={printing}
              className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl border border-border text-foreground font-medium hover:bg-muted disabled:opacity-60"
            >
              <UserRound size={18} />
              {t('postSalePrintBilledTo')}
            </button>
            <button
              onClick={onClose}
              disabled={printing}
              className="w-full px-4 py-2.5 text-sm font-medium text-muted-foreground hover:text-foreground"
            >
              {alreadyPrinted ? t('postSaleDone') : t('postSaleNoPrint')}
            </button>
          </div>
        ) : (
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (trimmedName) void print({ name: trimmedName, document: docNumber.trim() || undefined });
            }}
          >
            <p className="text-sm font-medium text-foreground">{t('postSalePrintBilledTo')}</p>
            <label className="block">
              <span className="text-xs text-muted-foreground">{t('postSaleBilledToName')}</span>
              <input
                autoFocus
                value={name}
                maxLength={60}
                onChange={(event) => setName(event.target.value)}
                className="mt-1 w-full px-3 py-2.5 text-sm border border-border rounded-lg bg-background focus:ring-2 focus:ring-brand focus:border-brand outline-none"
              />
            </label>
            <label className="block">
              <span className="text-xs text-muted-foreground">{t('postSaleBilledToDocument')}</span>
              <input
                value={docNumber}
                maxLength={30}
                onChange={(event) => setDocNumber(event.target.value)}
                className="mt-1 w-full px-3 py-2.5 text-sm border border-border rounded-lg bg-background focus:ring-2 focus:ring-brand focus:border-brand outline-none"
              />
            </label>
            <button
              type="button"
              onClick={() => setPicking(true)}
              className="w-full flex items-center justify-center gap-1.5 px-3 py-2 text-sm font-medium text-brand rounded-lg border border-dashed border-brand/40 hover:bg-brand-light"
            >
              <Search size={15} />
              {t('postSalePickCustomer')}
            </button>
            <p className="text-xs text-muted-foreground">{t('postSaleBilledToHint')}</p>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setMode('choose')}
                disabled={printing}
                className="flex-1 px-4 py-2.5 rounded-xl border border-border text-sm font-medium text-foreground hover:bg-muted"
              >
                {t('postSaleBack')}
              </button>
              <button
                type="submit"
                disabled={printing || !trimmedName}
                className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-brand text-white text-sm font-semibold hover:opacity-90 disabled:opacity-60"
              >
                <Printer size={16} />
                {t('postSalePrint')}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
