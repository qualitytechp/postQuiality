'use client';

import { Plus, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { useTranslations } from 'use-intl';
import { MAX_ORDER_TABS, useCartStore } from '@/store/cart';
import { useConfirm } from '@/hooks/use-confirm';
import type { CartItem } from '@/lib/types';

export default function OrderTabs() {
  const t = useTranslations('pos');
  const { confirm, ConfirmDialog } = useConfirm();
  const tabs = useCartStore((s) => s.tabs);
  const activeTabId = useCartStore((s) => s.activeTabId);
  const activeItems = useCartStore((s) => s.items);
  const activeCustomerName = useCartStore((s) => s.customer?.name);
  const newTab = useCartStore((s) => s.newTab);
  const switchTab = useCartStore((s) => s.switchTab);
  const closeTab = useCartStore((s) => s.closeTab);

  const handleNew = () => {
    if (!newTab()) toast.error(t('orderTabsLimit', { max: MAX_ORDER_TABS }));
  };

  const handleClose = async (tabId: string, items: CartItem[]) => {
    if (items.length > 0 && !await confirm(t('closeOrderTabConfirm'), { destructive: true, confirmLabel: t('closeOrderTab') })) return;
    closeTab(tabId);
  };

  return (
    <div className="flex items-center gap-1.5 min-w-0 overflow-x-auto" role="tablist" aria-label={t('orderTabs')}>
      {tabs.map((tab) => {
        const active = tab.id === activeTabId;
        const items = active ? activeItems : tab.order.items;
        const customerName = active ? activeCustomerName : tab.order.customer?.name;
        const label = t('orderTab', { number: tab.number });
        return (
          <div
            key={tab.id}
            className={`group flex shrink-0 items-center rounded-lg border text-sm transition-colors ${
              active
                ? 'border-brand bg-brand text-white'
                : 'border-border bg-card text-foreground hover:bg-muted'
            }`}
          >
            <button
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => switchTab(tab.id)}
              className="touch-target flex items-center gap-1.5 ps-3 pe-1 font-medium whitespace-nowrap"
              title={customerName ? `${label} · ${customerName}` : label}
            >
              <span>{label}</span>
              {customerName && <span className="max-w-[7rem] truncate font-normal opacity-80">· {customerName}</span>}
              {items.length > 0 && (
                <span className={`rounded-full px-1.5 text-xs tabular-nums ${active ? 'bg-white/25' : 'bg-muted text-muted-foreground'}`}>
                  {items.length}
                </span>
              )}
            </button>
            {tabs.length > 1 || items.length > 0 ? (
              <button
                type="button"
                onClick={() => handleClose(tab.id, items)}
                className={`touch-target rounded-md px-1.5 ${active ? 'hover:bg-white/20' : 'text-muted-foreground hover:bg-background'}`}
                title={t('closeOrderTab')}
                aria-label={`${t('closeOrderTab')}: ${label}`}
              >
                <X size={14} />
              </button>
            ) : (
              <span className="pe-2" />
            )}
          </div>
        );
      })}
      <button
        type="button"
        onClick={handleNew}
        disabled={tabs.length >= MAX_ORDER_TABS}
        className="touch-target shrink-0 gap-1 rounded-lg border border-dashed border-border px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted disabled:opacity-40"
        title={t('newOrderTab')}
      >
        <Plus size={14} />
        <span className="hidden sm:inline">{t('newOrderTab')}</span>
      </button>
      {ConfirmDialog}
    </div>
  );
}
