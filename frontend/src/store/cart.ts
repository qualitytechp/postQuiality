import { create } from 'zustand';
import type { Customer, Product, Addon, CartItem } from '@/lib/types';
import { generateCartItemId, normalizeCartItems } from '@/lib/cart-identity';
import { isWeighedProduct } from '@/lib/weight-input';

export { generateCartItemId, normalizeCartItems } from '@/lib/cart-identity';

export const MAX_ORDER_TABS = 8;

type OrderFields = Pick<CartState,
  'items' | 'orderType' | 'tableId' | 'heldOrderId' | 'customerId' | 'customer' | 'guestCount'
  | 'deliveryAddress' | 'onlinePlatform' | 'externalOrderId' | 'orderNotes'>;

/** A parallel order the cashier can switch to. The active tab's live data sits in the top-level fields. */
export interface OrderTab {
  id: string;
  number: number;
  order: OrderFields;
}

const EMPTY_ORDER: OrderFields = {
  items: [],
  orderType: 'dine_in',
  tableId: null,
  heldOrderId: null,
  customerId: null,
  customer: null,
  guestCount: 1,
  deliveryAddress: '',
  onlinePlatform: '',
  externalOrderId: '',
  orderNotes: '',
};

let tabSequence = 0;
const newTabId = () => `tab-${Date.now().toString(36)}-${++tabSequence}`;
const FIRST_TAB_ID = newTabId();

function currentOrder(state: CartState): OrderFields {
  const { items, orderType, tableId, heldOrderId, customerId, customer, guestCount, deliveryAddress, onlinePlatform, externalOrderId, orderNotes } = state;
  return { items, orderType, tableId, heldOrderId, customerId, customer, guestCount, deliveryAddress, onlinePlatform, externalOrderId, orderNotes };
}

function lowestFreeNumber(tabs: OrderTab[]): number {
  const used = new Set(tabs.map((tab) => tab.number));
  let number = 1;
  while (used.has(number)) number++;
  return number;
}

interface CartState {
  tabs: OrderTab[];
  activeTabId: string;
  /** Opens an empty order and switches to it, keeping the current one intact. Returns false at the tab limit. */
  newTab: () => boolean;
  switchTab: (tabId: string) => void;
  closeTab: (tabId: string) => void;

  items: CartItem[];
  orderType: 'dine_in' | 'takeaway' | 'delivery' | 'online';
  tableId: string | null;
  heldOrderId: string | null;
  customerId: number | string | null;
  customer: Customer | null;
  guestCount: number;
  deliveryAddress: string;
  onlinePlatform: string;
  externalOrderId: string;
  orderNotes: string;

  addItem: (product: Product, quantity?: number, addons?: Addon[], specialInstructions?: string) => void;
  updateItemDetails: (cartItemId: string, quantity: number, addons: Addon[], specialInstructions: string) => void;
  removeItem: (cartItemId: string) => void;
  updateQuantity: (cartItemId: string, quantity: number) => void;
  clearCart: () => void;
  loadItems: (items: CartItem[], tableId: string | null, customerId: number | string | null, guestCount: number, orderNotes?: string, heldOrderId?: string) => void;
  setOrderType: (type: CartState['orderType']) => void;
  setTableId: (id: string | null) => void;
  setCustomerId: (id: number | string | null) => void;
  setCustomer: (customer: Customer | null) => void;
  setGuestCount: (count: number) => void;
  setDeliveryAddress: (address: string) => void;
  setOnlinePlatform: (platform: string) => void;
  setExternalOrderId: (id: string) => void;
  setOrderNotes: (notes: string) => void;

  subtotal: () => number;
  itemCount: () => number;
}

export const useCartStore = create<CartState>((set, get) => ({
  ...EMPTY_ORDER,
  tabs: [{ id: FIRST_TAB_ID, number: 1, order: EMPTY_ORDER }],
  activeTabId: FIRST_TAB_ID,

  newTab: () => {
    const state = get();
    if (state.tabs.length >= MAX_ORDER_TABS) return false;
    const tab: OrderTab = { id: newTabId(), number: lowestFreeNumber(state.tabs), order: EMPTY_ORDER };
    const tabs = state.tabs.map((t) => (t.id === state.activeTabId ? { ...t, order: currentOrder(state) } : t));
    set({ ...EMPTY_ORDER, tabs: [...tabs, tab], activeTabId: tab.id });
    return true;
  },

  switchTab: (tabId) => {
    const state = get();
    const target = state.tabs.find((t) => t.id === tabId);
    if (!target || tabId === state.activeTabId) return;
    const tabs = state.tabs.map((t) => (t.id === state.activeTabId ? { ...t, order: currentOrder(state) } : t));
    set({ ...target.order, tabs, activeTabId: tabId });
  },

  closeTab: (tabId) => {
    const state = get();
    const index = state.tabs.findIndex((t) => t.id === tabId);
    if (index === -1) return;
    if (state.tabs.length === 1) {
      set({ ...EMPTY_ORDER });
      return;
    }
    const tabs = state.tabs.filter((t) => t.id !== tabId);
    if (tabId !== state.activeTabId) {
      set({ tabs });
      return;
    }
    const next = tabs[Math.min(index, tabs.length - 1)];
    set({ ...next.order, tabs, activeTabId: next.id });
  },

  addItem: (product, quantity = 1, addons = [], specialInstructions = '') => {
    const items = get().items;
    const itemId = generateCartItemId(product.id, addons, specialInstructions);
    const existing = items.find((i) => i.id === itemId);

    if (existing) {
      set({
        items: items.map((i) =>
          i.id === itemId ? { ...i, quantity: i.quantity + quantity } : i
        ),
      });
    } else {
      set({
        items: [...items, { id: itemId, product, quantity, addons, special_instructions: specialInstructions }],
      });
    }
  },

  updateItemDetails: (cartItemId, quantity, addons, specialInstructions) => {
    const items = get().items;
    const target = items.find((i) => i.id === cartItemId);
    if (!target) return;

    const newId = generateCartItemId(target.product.id, addons, specialInstructions);
    if (newId === cartItemId) {
      set({
        items: items.map((i) =>
          i.id === cartItemId ? { ...i, quantity, addons, special_instructions: specialInstructions } : i
        ),
      });
      return;
    }

    // The edit produced a config that matches another existing line — merge into it.
    const collision = items.find((i) => i.id === newId && i.id !== cartItemId);
    if (collision) {
      set({
        items: items
          .filter((i) => i.id !== cartItemId)
          .map((i) => (i.id === newId ? { ...i, quantity: i.quantity + quantity } : i)),
      });
    } else {
      set({
        items: items.map((i) =>
          i.id === cartItemId ? { ...i, id: newId, quantity, addons, special_instructions: specialInstructions } : i
        ),
      });
    }
  },

  removeItem: (cartItemId) => {
    set({ items: get().items.filter((i) => i.id !== cartItemId) });
  },

  updateQuantity: (cartItemId, quantity) => {
    if (quantity <= 0) {
      get().removeItem(cartItemId);
      return;
    }
    set({
      items: get().items.map((i) =>
        i.id === cartItemId ? { ...i, quantity } : i
      ),
    });
  },

  clearCart: () => {
    set({ ...EMPTY_ORDER });
  },

  loadItems: (items, tableId, customerId, guestCount, orderNotes, heldOrderId) => {
    set({ items: normalizeCartItems(items), tableId, heldOrderId: heldOrderId || null, customerId, guestCount, orderNotes: orderNotes || '' });
  },

  setOrderType: (type) => set((state) => ({
    orderType: type,
    deliveryAddress: type !== 'delivery' ? '' : state.deliveryAddress,
    onlinePlatform: type !== 'online' ? '' : state.onlinePlatform,
    externalOrderId: type !== 'online' ? '' : state.externalOrderId,
  })),
  setTableId: (id) => set({ tableId: id, heldOrderId: null }),
  setCustomerId: (id) => set({ customerId: id }),
  setCustomer: (customer) => set({ customer, customerId: customer?.id ?? null }),
  setGuestCount: (count) => set({ guestCount: count }),
  setDeliveryAddress: (address) => set({ deliveryAddress: address }),
  setOnlinePlatform: (platform) => set({ onlinePlatform: platform }),
  setExternalOrderId: (id) => set({ externalOrderId: id }),
  setOrderNotes: (notes) => set({ orderNotes: notes }),

  subtotal: () => {
    return get().items.reduce((sum, item) => {
      const itemPrice = Number(item.product?.price) || 0;
      const itemQty = Number(item.quantity) || 1;
      const addonTotal = (item.addons || []).reduce((a, addon) => a + (Number(addon.price) || 0) * (Number(addon.quantity) || 1), 0);
      return sum + (itemPrice + addonTotal) * itemQty;
    }, 0);
  },

  itemCount: () => {
    // Un producto pesado cuenta como una línea: sumar su peso daría recuentos
    // como "0,75 artículos", que no significan nada para el cajero.
    return get().items.reduce(
      (sum, item) => sum + (isWeighedProduct(item.product) ? 1 : item.quantity),
      0,
    );
  },
}));
