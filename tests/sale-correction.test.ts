/**
 * Sale correction: a returned sale's lines become POS cart items to be charged again.
 * Run: ts-node --transpile-only -P tests/tsconfig.json tests/sale-correction.test.ts
 */

const assert = require('node:assert/strict');
const Module = require('module');
const path = require('node:path');
const originalLoad = Module._load;
const frontendSrc = path.join(process.cwd(), 'frontend/src');

Module._load = function (request: string, parent: unknown, isMain: boolean) {
  if (request.startsWith('@/')) return originalLoad.call(this, path.join(frontendSrc, request.slice(2)), parent, isMain);
  return originalLoad.apply(this, arguments as any);
};

const { correctionCartItems } = require('../frontend/src/lib/sale-correction');

const product = (id: string, price: number) => ({ id, name: id, price, category_id: null, is_active: true });
const line = (id: number, productId: string, quantity: number, extra: Record<string, unknown> = {}) => ({
  item: { id, product_id: productId, product_name: `name-${productId}`, quantity, unit_price: 1, total: 1, addons: null, special_instructions: null, status: 'served', ...extra },
  quantity,
});

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

console.log('Sale correction');

check('lines become cart items with the current catalog product and the returned quantity', () => {
  const products = new Map([['p1', product('p1', 5800)], ['p2', product('p2', 2500)]]);
  const { items, missing } = correctionCartItems([line(1, 'p1', 2), line(2, 'p2', 0.75)], products);
  assert.deepEqual(missing, []);
  assert.equal(items.length, 2);
  assert.equal(items[0].product.price, 5800);
  assert.equal(items[0].quantity, 2);
  assert.equal(items[1].quantity, 0.75);
  assert.ok(items[0].id.length > 0, 'cart line id is generated');
});

check('products deleted since the sale are reported, not silently dropped', () => {
  const { items, missing } = correctionCartItems([line(1, 'p1', 1), line(2, 'gone', 1)], new Map([['p1', product('p1', 1000)]]));
  assert.equal(items.length, 1);
  assert.deepEqual(missing, ['name-gone']);
});

check('the same product sold on two lines merges into one cart line', () => {
  const { items } = correctionCartItems([line(1, 'p1', 1), line(2, 'p1', 2)], new Map([['p1', product('p1', 1000)]]));
  assert.equal(items.length, 1);
  assert.equal(items[0].quantity, 3);
});

check('add-ons and instructions are carried over and keep lines apart', () => {
  const products = new Map([['p1', product('p1', 1000)]]);
  const { items } = correctionCartItems([
    line(1, 'p1', 1, { addons: [{ id: 7, name: 'queso', price: 500, quantity: 1 }], special_instructions: 'sin sal' }),
    line(2, 'p1', 1),
  ], products);
  assert.equal(items.length, 2);
  const withAddon = items.find((i: { addons: unknown[] }) => i.addons.length > 0);
  assert.equal(withAddon.addons[0].name, 'queso');
  assert.equal(withAddon.addons[0].price, 500);
  assert.equal(withAddon.special_instructions, 'sin sal');
});

Module._load = originalLoad;
console.log(`\n${passed} passed`);
