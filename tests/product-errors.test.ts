/**
 * Product save errors map to one short, translated message instead of raw server text.
 * Run: ts-node --transpile-only -P tests/tsconfig.json tests/product-errors.test.ts
 */

const assert = require('node:assert/strict');
const { productErrorMessage, isValidPriceInput } = require('../frontend/src/lib/product-errors');

const fail = (status: number, error?: string, extra: Record<string, unknown> = {}) => ({ response: { status, data: { error, ...extra } } });
let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

console.log('Product save errors');

check('validation texts from the products route map to their own message', () => {
  const cases: [string, string][] = [
    ['Name and price are required', 'errorNameAndPriceRequired'],
    ['Name is required', 'errorNameRequired'],
    ['price must be a finite non-negative number', 'errorInvalidPrice'],
    ['cost_price must be a finite number between 0 and the maximum supported value', 'errorInvalidCost'],
    ['stock_quantity must be a finite number between 0 and the maximum supported value', 'errorInvalidStock'],
    ['low_stock_threshold must be a finite number between 0 and the maximum supported value', 'errorInvalidStock'],
    ['cb_percent must be a number between 0 and 100', 'errorInvalidCashback'],
    ['Category not found or inactive', 'errorCategoryMissing'],
    ['Unknown tax_category_id "gst_5" for country CO', 'errorTaxCategory'],
    ['No configured tax categories are available for country CO and business type supermarket', 'errorTaxCategory'],
    ['Invalid image format. Supported: webp, png, jpeg', 'errorImage'],
    ['Image too large (max 50,000 characters)', 'errorImage'],
    ['sale_unit must be one of: unit, kg, g, lb, oz, l, ml', 'errorSaleUnit'],
    ['allow_fractional_quantity requires a weighted sale_unit', 'errorSaleUnit'],
    ['Unknown or inactive addon_group_ids: ag-1', 'errorAddonGroups'],
    ['A combo cannot contain another combo', 'errorComboComponents'],
    ['Component 2: product not found', 'errorComboComponents'],
    ['A component appears twice; use a larger quantity instead', 'errorComboComponents'],
  ];
  for (const [text, key] of cases) assert.equal(productErrorMessage(fail(400, text)).key, key, text);
});

check('a barcode clash names the product that already has it', () => {
  assert.deepEqual(
    productErrorMessage(fail(400, 'Another product already uses this barcode', { conflict_product: { id: 'p1', name: 'ACEITE DIANA' } })),
    { key: 'errorBarcodeTakenBy', values: { name: 'ACEITE DIANA' } },
  );
  assert.equal(productErrorMessage(fail(400, 'Another product already uses this barcode')).key, 'errorBarcodeTaken');
});

check('status-level failures get their own message', () => {
  assert.equal(productErrorMessage(new Error('Network Error')).key, 'errorNoConnection');
  assert.equal(productErrorMessage(fail(403, 'Forbidden')).key, 'errorNoPermission');
  assert.equal(productErrorMessage(fail(429)).key, 'errorTooManyAttempts');
  assert.equal(productErrorMessage(fail(404, 'Product not found')).key, 'errorProductGone');
});

check('anything unknown falls back to a short generic message, never the raw text', () => {
  assert.equal(productErrorMessage(fail(500, 'Internal server error')).key, 'errorSaveFailed');
  assert.equal(productErrorMessage(fail(400, 'SQLITE_CONSTRAINT: something odd')).key, 'errorSaveFailed');
  assert.equal(productErrorMessage(fail(400)).key, 'errorSaveFailed');
});

check('price input check rejects what the server would refuse', () => {
  for (const ok of ['5800', '0', '12.5', ' 300 ']) assert.equal(isValidPriceInput(ok), true, ok);
  for (const bad of ['', '  ', '-1', 'abc', '5,800']) assert.equal(isValidPriceInput(bad), false, bad);
});

console.log(`\n${passed} passed`);
