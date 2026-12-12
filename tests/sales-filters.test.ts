/**
 * Integration Test: sales list search and filters (GET /api/orders, GET /api/orders/filter-options)
 *
 * Usage: node tests/run-electron-node-test.cjs tests/sales-filters.test.ts
 */

const Module = require('module');
const originalLoad = Module._load;
const fs = require('fs');
const os = require('os');
const path = require('path');
const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flo-sales-filters-'));
Module._load = function (request: string, parent: unknown, isMain: boolean) {
  if (request === 'electron') return { app: { isPackaged: true, getPath: () => testDir, getVersion: () => 'test' } };
  return originalLoad.apply(this, arguments as any);
};

process.env.JWT_SECRET = 'test-secret-sales-filters';

const {
  initTestDb, createApp, startServer,
  seedOwnerUser, api, assert, assertEqual, getResults, closeDatabase,
} = require('./helpers/test-setup');

const { orderRoutes } = require('../main/routes/orders');

type SeedSale = {
  number: string;
  userId: string;
  createdAt: string;
  product: string;
  paymentStatus: string;
  method: string;
  customerId?: string;
};

function seedSale(db: any, sale: SeedSale) {
  const order = db.prepare(`
    INSERT INTO orders (order_number, user_id, customer_id, type, status, subtotal, total, created_at, updated_at)
    VALUES (?, ?, ?, 'takeaway', 'completed', 1000, 1000, ?, ?)
  `).run(sale.number, sale.userId, sale.customerId ?? null, sale.createdAt, sale.createdAt);
  db.prepare(`
    INSERT INTO order_items (order_id, product_id, product_name, quantity, unit_price, subtotal, total, created_at, updated_at)
    VALUES (?, 'p-1', ?, 1, 1000, 1000, 1000, ?, ?)
  `).run(order.lastInsertRowid, sale.product, sale.createdAt, sale.createdAt);
  db.prepare(`
    INSERT INTO bills (bill_number, order_id, subtotal, total, balance, payment_status, payment_details, created_at, updated_at)
    VALUES (?, ?, 1000, 1000, 0, ?, ?, ?, ?)
  `).run(`INV-${sale.number}`, order.lastInsertRowid, sale.paymentStatus, JSON.stringify([{ method: sale.method, amount: 1000 }]), sale.createdAt, sale.createdAt);
}

const numbersOf = (response: any): string =>
  (response.data.orders || []).map((order: any) => order.order_number).sort().join(',');

async function main() {
  console.log('Integration Test: sales list search and filters');
  console.log('='.repeat(60));

  const db = initTestDb();
  const { userId: ownerId, authHeader } = seedOwnerUser(db);
  db.prepare(`INSERT INTO users (id, name, email, password, role, is_active, created_at, updated_at)
    VALUES ('cashier-sf', 'Laura Caja', 'laura@test.local', 'x', 'cashier', 1, datetime('now'), datetime('now'))`).run();
  db.prepare(`INSERT INTO users (id, name, email, password, role, is_active, created_at, updated_at)
    VALUES ('idle-sf', 'Sin Ventas', 'idle@test.local', 'x', 'cashier', 1, datetime('now'), datetime('now'))`).run();
  db.prepare(`INSERT INTO customers (id, name, phone, created_at, updated_at)
    VALUES ('cust-sf', 'María Gómez', '3001234567', datetime('now'), datetime('now'))`).run();
  db.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('timezone', 'America/Bogota')`).run();

  // 2026-03-10 22:30 in Bogota is 2026-03-11 03:30 UTC: it belongs to the store's 10th.
  seedSale(db, { number: 'S-001', userId: ownerId, createdAt: '2026-03-11 03:30:00', product: 'Arepa de choclo', paymentStatus: 'paid', method: 'cash' });
  seedSale(db, { number: 'S-002', userId: 'cashier-sf', createdAt: '2026-03-11 15:00:00', product: 'Panela redonda', paymentStatus: 'paid', method: 'Transferencia', customerId: 'cust-sf' });
  seedSale(db, { number: 'S-003', userId: 'cashier-sf', createdAt: '2026-03-12 15:00:00', product: 'Café 50%_descuento', paymentStatus: 'unpaid', method: 'cash' });

  const app = createApp({ '/api/orders': orderRoutes });
  const { baseUrl, server } = await startServer(app);
  const get = (query: string) => api(baseUrl, `/api/orders?${query}`, { headers: authHeader });

  try {
    console.log('\n─── Search ───');
    assertEqual(numbersOf(await get('q=panela')), 'S-002', 'search matches a product name');
    assertEqual(numbersOf(await get('q=gómez')), 'S-002', 'search matches the customer name');
    assertEqual(numbersOf(await get('q=300123')), 'S-002', 'search matches the customer phone');
    assertEqual(numbersOf(await get('q=INV-S-003')), 'S-003', 'search matches the bill number');
    assertEqual(numbersOf(await get('q=S-001')), 'S-001', 'search matches the sale number');
    assertEqual(numbersOf(await get(`q=${encodeURIComponent('50%_')}`)), 'S-003', 'LIKE wildcards in the search are taken literally');
    assertEqual(numbersOf(await get(`q=${encodeURIComponent('%')}`)), 'S-003', 'a bare % only matches a literal percent sign');

    console.log('\n─── Filters ───');
    assertEqual(numbersOf(await get('user_id=cashier-sf')), 'S-002,S-003', 'seller filter');
    assertEqual(numbersOf(await get('payment_method=Transferencia')), 'S-002', 'payment method filter reads the bill payment details');
    assertEqual(numbersOf(await get('payment_status=unpaid,partial')), 'S-003', 'payment status filter');
    assertEqual(numbersOf(await get('payment_status=bogus')), 'S-001,S-002,S-003', 'unknown payment statuses are ignored');
    assertEqual(numbersOf(await get('start_date=2026-03-10&end_date=2026-03-10')), 'S-001', 'date range follows the store timezone, not UTC');
    assertEqual(numbersOf(await get('start_date=2026-03-11&end_date=2026-03-12')), 'S-002,S-003', 'multi-day range');
    assertEqual(numbersOf(await get('user_id=cashier-sf&payment_method=cash')), 'S-003', 'filters combine');

    console.log('\n─── Pagination keeps filters ───');
    const firstPage = await get('user_id=cashier-sf&per_page=1');
    assertEqual(numbersOf(firstPage), 'S-003', 'first filtered page');
    assert(typeof firstPage.data.nextCursor === 'number', 'first filtered page exposes a cursor');
    const secondPage = await get(`user_id=cashier-sf&per_page=1&before_id=${firstPage.data.nextCursor}`);
    assertEqual(numbersOf(secondPage), 'S-002', 'next page continues inside the filter');

    console.log('\n─── Filter options ───');
    const options = await api(baseUrl, '/api/orders/filter-options', { headers: authHeader });
    assertEqual(options.status, 200, 'filter options load');
    assertEqual(options.data.sellers.map((seller: any) => seller.id).sort().join(','), ['cashier-sf', ownerId].sort().join(','), 'only staff with sales are listed as sellers');
    assertEqual(options.data.payment_methods.join(','), 'cash,Transferencia', 'payment methods come from recorded payments');
  } finally {
    server.close();
    closeDatabase();
    fs.rmSync(testDir, { recursive: true, force: true });
  }

  const { passed, failed, total } = getResults();
  console.log(`\n${'='.repeat(60)}`);
  console.log(`Results: ${passed}/${total} passed, ${failed} failed`);
  if (failed > 0) {
    console.error('FAILED');
    process.exit(1);
  } else {
    console.log('ALL PASSED');
  }
}

main().catch((err) => {
  console.error('Test crashed:', err);
  process.exit(1);
});
