import type { Addon, CartItem, OrderItem, Product } from '@/lib/types';
import { normalizeCartItems } from '@/lib/cart-identity';

export interface CorrectionLine {
  item: OrderItem;
  quantity: number;
}

/**
 * Rebuilds a returned sale's lines as POS cart items. Prices come from the current catalog
 * (the sale is charged again), so a wrong price is fixed on the product first.
 */
export function correctionCartItems(
  lines: CorrectionLine[],
  products: Map<string, Product>,
): { items: CartItem[]; missing: string[] } {
  const items: CartItem[] = [];
  const missing: string[] = [];
  for (const { item, quantity } of lines) {
    const product = products.get(String(item.product_id));
    if (!product) {
      missing.push(item.product_name);
      continue;
    }
    const addons: Addon[] = (item.addons || []).map((addon) => ({
      id: String(addon.id ?? addon.name),
      addon_group_id: '',
      name: addon.name,
      price: Number(addon.price) || 0,
      quantity: addon.quantity ?? 1,
      is_active: true,
      sort_order: 0,
    }));
    items.push({ id: '', product, quantity, addons, special_instructions: item.special_instructions || '' });
  }
  return { items: normalizeCartItems(items), missing };
}
