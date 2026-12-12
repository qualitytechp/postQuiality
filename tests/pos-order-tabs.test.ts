/**
 * POS order tabs: several orders kept side by side in the cart store.
 * Run: ts-node --transpile-only -P tests/tsconfig.json tests/pos-order-tabs.test.ts
 */

const assert = require('node:assert/strict');
const Module = require('module');
const path = require('node:path');
const frontendRequire = Module.createRequire(path.join(process.cwd(), 'frontend/package.json'));
const originalLoad = Module._load;
const frontendSrc = path.join(process.cwd(), 'frontend/src');

Module._load = function (request: string, parent: unknown, isMain: boolean) {
  if (request === 'zustand') return originalLoad.call(this, frontendRequire.resolve('zustand'), parent, isMain);
  if (request.startsWith('@/')) return originalLoad.call(this, path.join(frontendSrc, request.slice(2)), parent, isMain);
  return originalLoad.apply(this, arguments as any);
};

const { useCartStore, MAX_ORDER_TABS } = require('../frontend/src/store/cart');

const product = (id: string, price: number) => ({ id, name: id, price, category_id: null, is_active: true });
const cart = () => useCartStore.getState();
const results: string[] = [];
function check(name: string, fn: () => void) {
  fn();
  results.push(name);
  console.log(`  ✓ ${name}`);
}

console.log('POS order tabs');

check('starts with one empty order', () => {
  assert.equal(cart().tabs.length, 1);
  assert.equal(cart().tabs[0].number, 1);
  assert.equal(cart().activeTabId, cart().tabs[0].id);
});

const firstTabId = cart().activeTabId;
cart().addItem(product('arepa', 3000), 2);
cart().setCustomer({ id: 'c1', name: 'María' });
cart().setOrderNotes('sin sal');

check('a new tab starts empty and keeps the previous order', () => {
  assert.equal(cart().newTab(), true);
  assert.equal(cart().tabs.length, 2);
  assert.equal(cart().items.length, 0);
  assert.equal(cart().customer, null);
  assert.equal(cart().orderNotes, '');
  assert.equal(cart().tabs[1].number, 2);
  const saved = cart().tabs.find((tab: { id: string }) => tab.id === firstTabId).order;
  assert.equal(saved.items[0].quantity, 2);
  assert.equal(saved.customer.name, 'María');
});

const secondTabId = cart().activeTabId;
cart().addItem(product('panela', 2500), 1);

check('switching back restores the first order exactly', () => {
  cart().switchTab(firstTabId);
  assert.equal(cart().activeTabId, firstTabId);
  assert.equal(cart().items.length, 1);
  assert.equal(cart().items[0].product.id, 'arepa');
  assert.equal(cart().subtotal(), 6000);
  assert.equal(cart().customer.name, 'María');
  assert.equal(cart().orderNotes, 'sin sal');
});

check('edits on one tab do not leak into the other', () => {
  cart().addItem(product('arepa', 3000), 1);
  cart().switchTab(secondTabId);
  assert.equal(cart().items.length, 1);
  assert.equal(cart().items[0].product.id, 'panela');
  cart().switchTab(firstTabId);
  assert.equal(cart().items[0].quantity, 3);
});

check('clearing the cart empties only the active order', () => {
  cart().clearCart();
  assert.equal(cart().items.length, 0);
  assert.equal(cart().tabs.length, 2);
  cart().switchTab(secondTabId);
  assert.equal(cart().items[0].product.id, 'panela');
});

check('finishing a sale closes its tab and moves to the remaining order', () => {
  cart().switchTab(firstTabId);
  cart().addItem(product('cafe', 2000), 1);
  cart().closeTab(firstTabId);
  assert.equal(cart().tabs.length, 1);
  assert.equal(cart().activeTabId, secondTabId);
  assert.equal(cart().items[0].product.id, 'panela');
});

check('closing a background tab (sale finished after switching away) leaves the active order alone', () => {
  const backgroundId = cart().activeTabId;
  cart().newTab();
  const activeId = cart().activeTabId;
  cart().addItem(product('queso', 9000), 1);
  cart().closeTab(backgroundId);
  assert.equal(cart().activeTabId, activeId);
  assert.equal(cart().items[0].product.id, 'queso');
  assert.equal(cart().tabs.length, 1);
});

check('closing the last tab just empties it', () => {
  const onlyId = cart().activeTabId;
  cart().closeTab(onlyId);
  assert.equal(cart().tabs.length, 1);
  assert.equal(cart().activeTabId, onlyId);
  assert.equal(cart().items.length, 0);
});

check('numbers reuse the lowest free slot and the tab limit holds', () => {
  while (cart().tabs.length < MAX_ORDER_TABS) assert.equal(cart().newTab(), true);
  assert.equal(cart().newTab(), false);
  const numbers = cart().tabs.map((tab: { number: number }) => tab.number).sort((a: number, b: number) => a - b);
  assert.equal(new Set(numbers).size, MAX_ORDER_TABS);
  const third = cart().tabs[2];
  cart().closeTab(third.id);
  cart().newTab();
  assert.equal(cart().tabs[cart().tabs.length - 1].number, third.number);
});

Module._load = originalLoad;
console.log(`\n${results.length} passed`);
