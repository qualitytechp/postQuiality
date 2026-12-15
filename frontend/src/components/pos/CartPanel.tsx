'use client';

import {
  ShoppingCart, UtensilsCrossed, Package, Truck, Globe,
  Plus, Minus, Trash2, Pause, MapPin, SquarePen,
  Users,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useCartStore } from '@/store/cart';
import { useHeldOrdersStore } from '@/store/held-orders';
import { usePosSettingsStore } from '@/store/pos-settings';
import { useTranslations, useLocale } from 'use-intl';
import toast from 'react-hot-toast';
import type { Table, Order, OrderItem, CartItem } from '@/lib/types';
import { useFormatCurrency } from '@/hooks/useFormatCurrency';
import { clampWeightPrecision, formatWeight, isWeighedProduct } from '@/lib/weight-input';
import { useConfirm } from '@/hooks/use-confirm';
import { useBusinessFeatures } from '@/hooks/useBusinessFeatures';
import { useTaxPreview } from '@/hooks/use-tax-preview';

interface Props {
  tables: Table[];
  currency: string;
  submitting: boolean;
  onPlaceOrder: () => void;
  onShowTablePicker: () => void;
  onEditItem?: (item: CartItem) => void;
  variant?: 'sidebar' | 'drawer';
  existingOrder?: Order | null;
}

const orderTypeIcons = {
  dine_in: UtensilsCrossed,
  takeaway: Package,
  delivery: Truck,
  online: Globe,
};

export default function CartPanel({ tables, submitting, onPlaceOrder, onEditItem, variant = 'sidebar', existingOrder }: Props) {
  const cart = useCartStore();
  const heldOrders = useHeldOrdersStore();
  const billingType = usePosSettingsStore((s) => s.billingType);
  const t = useTranslations('pos');
  const tCommon = useTranslations('common');
  const tProducts = useTranslations('products');
  const locale = useLocale();
  const unitLabel = (unit: string | undefined) =>
    tProducts(`saleUnit${String(unit).charAt(0).toUpperCase()}${String(unit).slice(1)}` as never);
  const { isRestaurant } = useBusinessFeatures();
  const fmt = useFormatCurrency();
  const { confirm, ConfirmDialog } = useConfirm();
  const canHold = isRestaurant && cart.orderType === 'dine_in' && cart.tableId && cart.items.length > 0 && billingType === 'postpaid';
  // Coincide con `shouldTakePaymentNow` en pos/page.tsx: si el negocio cobra
  // por adelantado, este botón abre el cobro ahí mismo en vez de mandar el
  // pedido a cocina para pagar después.
  const collectsPaymentNow = billingType === 'prepaid';
  const { tax, loading: totalLoading } = useTaxPreview(cart.items, cart.customerId);
  const cartTotal = tax ? tax.total : cart.subtotal();
  const newestFirst = [...cart.items].reverse();

  const handleHold = async () => {
    if (!cart.tableId) {
      toast.error(t('selectTableFirst'));
      return;
    }
    if (cart.items.length === 0) {
      toast.error(t('cartEmpty'));
      return;
    }
    const tableName = tables.find((t) => t.id === cart.tableId)?.name || cart.tableId;
    try {
      await heldOrders.holdOrder(cart.tableId, cart.items, cart.customerId, cart.guestCount, cart.orderNotes);
      cart.clearCart();
      toast.success(t('orderHeldFor', { table: tableName }));
    } catch {
      toast.error(t('holdOrderFailed'));
    }
  };

  const isDrawer = variant === 'drawer';

  const handleClear = async () => {
    if (await confirm(t('clearCartConfirm'), { confirmLabel: t('clearCart'), destructive: true })) cart.clearCart();
  };

  return (
    <div className={
      isDrawer
        ? 'flex flex-col w-full'
        : 'w-full h-full bg-card rounded-xl border border-border dark:border-border flex flex-col shadow-sm'
    }>
      {/* Order Type — a counter store always sells takeaway, so it has nothing to pick. */}
      {isRestaurant && <div className="p-3 border-b border-border dark:border-border space-y-2">
        <div className="flex gap-1 bg-muted rounded-lg p-1">
          {(['dine_in', 'takeaway', 'delivery', 'online'] as const)
            .filter((type) => isRestaurant || type !== 'dine_in')
            .map((type) => {
              const Icon = orderTypeIcons[type];
              const label = type === 'dine_in' ? t('orderTypeDineIn') : type === 'takeaway' ? t('orderTypeTakeaway') : type === 'delivery' ? t('orderTypeDelivery') : t('orderTypeOnline');
              return (
                <button
                  key={type}
                  onClick={() => cart.setOrderType(type)}
                  className={`touch-target flex-1 gap-1 px-2 rounded-md text-xs font-medium transition-colors ${
                    cart.orderType === type
                      ? 'bg-card text-brand shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <Icon size={14} />
                  {label}
                </button>
              );
            })}
        </div>

        {cart.orderType === 'dine_in' && (
          <div className="flex items-center justify-between rounded-lg border border-border bg-card px-3 py-2">
            <div className="flex items-center gap-2 text-sm text-muted-foreground"><Users size={15} /><span>{t('pax')}</span></div>
            <div className="flex items-center gap-2">
              <button type="button" aria-label={t('decreasePax')} onClick={() => cart.setGuestCount(Math.max(1, cart.guestCount - 1))} className="touch-target rounded-full bg-muted"><Minus size={15} /></button>
              <input aria-label={t('pax')} inputMode="numeric" type="number" min="1" max="99" value={cart.guestCount} onChange={(e) => cart.setGuestCount(Math.min(99, Math.max(1, Number(e.target.value) || 1)))} className="w-12 text-center text-base font-semibold border-0 outline-none bg-transparent" />
              <button type="button" aria-label={t('increasePax')} onClick={() => cart.setGuestCount(Math.min(99, cart.guestCount + 1))} className="touch-target rounded-full bg-muted"><Plus size={15} /></button>
            </div>
          </div>
        )}

        {/* Delivery address — shown inline when delivery is selected */}
        {cart.orderType === 'delivery' && (
          <div className="flex items-center gap-2">
            <MapPin size={14} className="text-gray-400 shrink-0" />
            <input
              type="text"
              value={cart.deliveryAddress}
              onChange={(e) => cart.setDeliveryAddress(e.target.value)}
              placeholder={t('deliveryAddress')}
              className="flex-1 min-h-11 px-3 py-2 text-sm border border-border bg-card rounded-lg focus:ring-2 focus:ring-brand focus:border-brand outline-none"
            />
          </div>
        )}

        {/* Online platform + external order id — shown inline when online is selected */}
        {cart.orderType === 'online' && (
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <Globe size={14} className="text-gray-400 shrink-0" />
              <input
                type="text"
                value={cart.onlinePlatform}
                onChange={(e) => cart.setOnlinePlatform(e.target.value)}
                placeholder={t('onlinePlatformPlaceholder')}
                className="flex-1 min-h-11 px-3 py-2 text-sm border border-border bg-card rounded-lg focus:ring-2 focus:ring-brand focus:border-brand outline-none"
              />
            </div>
            <input
              type="text"
              value={cart.externalOrderId}
              onChange={(e) => cart.setExternalOrderId(e.target.value)}
              placeholder={t('externalOrderIdPlaceholder')}
              className="flex-1 min-h-11 px-3 py-2 text-sm border border-border bg-card rounded-lg focus:ring-2 focus:ring-brand focus:border-brand outline-none"
            />
          </div>
        )}
      </div>}

      <div className="flex items-end justify-between gap-3 px-3 py-2 border-b border-border dark:border-border">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('total')}</p>
          <p className="text-xs text-muted-foreground">{t('itemCount', { count: cart.itemCount() })}</p>
        </div>
        <span className={`text-3xl font-black tabular-nums text-foreground transition-opacity ${totalLoading ? 'opacity-60' : ''}`}>{fmt(cartTotal)}</span>
      </div>

      {/* Cart Items — cabecera y pie ceden relleno para que la comanda, lo
          único que crece con el pedido, se lleve el alto libre. */}
      <div className={isDrawer ? 'overflow-y-auto p-3 max-h-[40vh]' : 'flex-1 overflow-y-auto p-3'}>
        {/* Previously ordered items (add-items mode) */}
        {existingOrder && existingOrder.items && existingOrder.items.filter((i: OrderItem) => i.status !== 'cancelled').length > 0 && (
          <div className="mb-3 pb-3 border-b border-dashed border-border">
            <p className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">{t('alreadyOrdered')}</p>
            <div className="space-y-1.5">
              {existingOrder.items.filter((i: OrderItem) => i.status !== 'cancelled').map((item: OrderItem) => (
                <div key={item.id} className="flex justify-between items-center">
                  <span className="text-xs text-muted-foreground">{item.quantity}× {item.product_name}</span>
                  <span className="text-xs text-gray-400">{fmt(Number(item.total))}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {cart.items.length === 0 ? (
          <div className={`flex flex-col items-center justify-center text-gray-400 ${existingOrder ? 'py-4' : isDrawer ? 'py-8' : 'h-full'}`}>
            <ShoppingCart size={existingOrder ? 24 : 40} />
            <p className="mt-2 text-sm">{existingOrder ? t('addNewItemsAbove') : t('cartEmpty')}</p>
          </div>
        ) : (
          <div className="divide-y divide-border/60">
            {newestFirst.map((item) => {
              const addonTotal = (item.addons || []).reduce(
                (sum, a) => sum + (Number(a.price) || 0) * (Number(a.quantity) || 1), 0,
              );
              const lineTotal = (Number(item.product.price) + addonTotal) * Number(item.quantity);
              const weighed = isWeighedProduct(item.product);
              return (
              <div key={item.id} className="py-2 first:pt-0 last:pb-0">
                <div className="flex items-baseline gap-2">
                  <p className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground" title={item.product.name}>
                    {item.product.name}
                  </p>
                  <span className="shrink-0 text-base font-bold tabular-nums text-foreground">{fmt(lineTotal)}</span>
                </div>
                <div className="mt-1 flex items-center gap-1.5">
                  <span className="min-w-0 flex-1 truncate text-xs tabular-nums text-muted-foreground">
                    {fmt(Number(item.product.price))}
                    {weighed ? `/${unitLabel(item.product.sale_unit)}` : ` × ${item.quantity}`}
                  </span>
                  {onEditItem && !weighed && isRestaurant && (
                    <button
                      onClick={() => onEditItem(item)}
                      className="touch-target shrink-0 gap-1 rounded-full bg-amber-100 px-3 text-xs font-medium text-amber-700 transition-colors hover:bg-amber-200 active:bg-amber-200"
                    >
                      <SquarePen size={12} />
                      {tCommon('edit')}
                    </button>
                  )}
                  {weighed ? (
                    // Un contador de +1 saltaría de kilo en kilo: el peso se
                    // corrige volviendo al teclado donde se escribió.
                    <button
                      onClick={() => onEditItem?.(item)}
                      disabled={!onEditItem}
                      className="touch-target shrink-0 gap-1 rounded-full bg-amber-100 px-3 text-sm font-semibold tabular-nums text-amber-700 transition-colors hover:bg-amber-200 active:bg-amber-200 disabled:opacity-70"
                    >
                      <SquarePen size={12} />
                      {formatWeight(item.quantity, clampWeightPrecision(item.product.weight_precision), locale)}
                      {' '}{unitLabel(item.product.sale_unit)}
                    </button>
                  ) : (
                    <div className="flex shrink-0 items-center rounded-full bg-muted">
                      <button
                        onClick={() => cart.updateQuantity(item.id, item.quantity - 1)}
                        className="touch-target rounded-full transition-colors hover:bg-muted-foreground/10"
                        aria-label={t('remove')}
                      >
                        <Minus size={16} />
                      </button>
                      <span className="w-7 text-center text-base font-bold tabular-nums">{item.quantity}</span>
                      <button
                        onClick={() => cart.updateQuantity(item.id, item.quantity + 1)}
                        className="touch-target rounded-full transition-colors hover:bg-muted-foreground/10"
                        aria-label={t('addItems')}
                      >
                        <Plus size={16} />
                      </button>
                    </div>
                  )}
                  <button
                    onClick={() => cart.removeItem(item.id)}
                    className="touch-target -me-2 shrink-0 rounded-full text-gray-300 transition-colors hover:bg-red-50 hover:text-red-500 active:bg-red-50"
                    aria-label={t('remove')}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
                {(item.addons.length > 0 || item.special_instructions) && (
                  <div className="min-w-0">
                    {item.addons.map((a) => (
                      <p key={a.id} className="break-words text-xs text-gray-400">
                        + {a.name}{(a.quantity || 1) > 1 ? ` ×${a.quantity}` : ''} {Number(a.price) > 0 && `(${fmt(Number(a.price) * (a.quantity || 1))})`}
                      </p>
                    ))}
                    {item.special_instructions && (
                      <p className="break-words text-xs italic text-gray-400">{item.special_instructions}</p>
                    )}
                  </div>
                )}
              </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Cart Footer */}
      <div className="p-3 border-t border-border dark:border-border">
        {/* Order Notes — kitchen instructions, which a counter store has no use for. */}
        {isRestaurant && cart.items.length > 0 && (
          <div className="mb-2">
            <textarea
              value={cart.orderNotes}
              onChange={(e) => cart.setOrderNotes(e.target.value.slice(0, 200))}
              placeholder={t('orderNotesPlaceholder')}
              rows={2}
              maxLength={200}
              className="w-full min-h-14 px-3 py-2 text-sm border border-border bg-card rounded-lg resize-none focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
            />
            <p className="text-xs text-gray-400 text-end mt-0.5">{cart.orderNotes.length}/200</p>
          </div>
        )}
        <div className="flex gap-2">
          {cart.items.length > 0 && (
            <Button variant="outline" onClick={handleClear} className="h-14 px-4" title={t('clearCart')} aria-label={t('clearCart')}>
              <Trash2 size={18} />
            </Button>
          )}
          {canHold && (
            <Button variant="outline" onClick={handleHold} className="h-14 flex-1">
              <Pause size={14} className="me-1" /> {t('holdButton')}
            </Button>
          )}
          <Button
            onClick={onPlaceOrder}
            disabled={submitting || cart.items.length === 0}
            className="h-14 flex-1 text-lg font-bold"
            size="lg"
          >
            {submitting
              ? t('placing')
              : collectsPaymentNow
                ? cart.items.length > 0 ? `${t('pay')} · ${fmt(cartTotal)}` : t('pay')
                : t('placeOrderButton')}
          </Button>
        </div>
      </div>
      {ConfirmDialog}
    </div>
  );
}
