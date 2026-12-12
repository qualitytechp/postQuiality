/**
 * Turns a failed product save into a short message a cashier can act on.
 * The backend's validation text is for developers; this maps it to one translation key.
 */
export type ProductErrorKey =
  | 'errorNoConnection'
  | 'errorNoPermission'
  | 'errorTooManyAttempts'
  | 'errorNameAndPriceRequired'
  | 'errorNameRequired'
  | 'errorInvalidPrice'
  | 'errorInvalidCost'
  | 'errorInvalidStock'
  | 'errorInvalidCashback'
  | 'errorBarcodeTaken'
  | 'errorBarcodeTakenBy'
  | 'errorCategoryMissing'
  | 'errorTaxCategory'
  | 'errorImage'
  | 'errorSaleUnit'
  | 'errorAddonGroups'
  | 'errorProductGone'
  | 'errorComboComponents'
  | 'errorSaveFailed';

export interface ProductErrorMessage {
  key: ProductErrorKey;
  values?: Record<string, string>;
}

interface ApiErrorShape {
  response?: { status?: number; data?: { error?: unknown; conflict_product?: { name?: unknown } } };
}

const RULES: [RegExp, ProductErrorKey][] = [
  [/^Name and price are required/, 'errorNameAndPriceRequired'],
  [/^Name is required/, 'errorNameRequired'],
  [/^price must/, 'errorInvalidPrice'],
  [/^cost_price must/, 'errorInvalidCost'],
  [/^(stock_quantity|low_stock_threshold) must/, 'errorInvalidStock'],
  [/^cb_percent must/, 'errorInvalidCashback'],
  [/^Category not found|^category_id must/, 'errorCategoryMissing'],
  [/tax_category|tax categories|^tax_behavior/, 'errorTaxCategory'],
  [/image/i, 'errorImage'],
  [/^(sale_unit|allow_fractional_quantity|weight_precision)/, 'errorSaleUnit'],
  [/addon_group/, 'errorAddonGroups'],
  [/^Product not found/, 'errorProductGone'],
  [/combo|^Component|^components|component appears/i, 'errorComboComponents'],
];

export function productErrorMessage(error: unknown): ProductErrorMessage {
  const response = (error as ApiErrorShape)?.response;
  if (!response) return { key: 'errorNoConnection' };
  if (response.status === 403) return { key: 'errorNoPermission' };
  if (response.status === 429) return { key: 'errorTooManyAttempts' };

  const text = typeof response.data?.error === 'string' ? response.data.error : '';
  if (text.startsWith('Another product already uses this barcode')) {
    const name = response.data?.conflict_product?.name;
    return typeof name === 'string' && name ? { key: 'errorBarcodeTakenBy', values: { name } } : { key: 'errorBarcodeTaken' };
  }
  const rule = RULES.find(([pattern]) => pattern.test(text));
  return { key: rule ? rule[1] : 'errorSaveFailed' };
}

/** Plain-number check for a price typed by hand, before it reaches the server. */
export function isValidPriceInput(raw: string): boolean {
  const trimmed = raw.trim();
  return trimmed !== '' && Number.isFinite(Number(trimmed)) && Number(trimmed) >= 0;
}
