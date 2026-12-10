/**
 * Item refunds for a counter store: lines that never went through a kitchen
 * (still 'pending'), several lines under one manager PIN, part of a line
 * (1 of 3 bottles, 0.5 of 1.25 kg), stock put back only when asked, and a
 * refund window the owner configures.
 *
 * Every call that reaches PIN approval spends the 5-attempt budget keyed by
 * IP; this file stays at 4 so it never trips the limiter.
 *
 * Usage: node tests/run-electron-node-test.cjs tests/refunds-items.test.ts
 */
const Module = require('module');
const originalLoad = Module._load;
const fs = require('fs');
const os = require('os');
const path = require('path');
const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flo-refunds-items-'));
Module._load = function (request: string) {
  if (request === 'electron') return { app: { isPackaged: true, getPath: () => testDir, getVersion: () => 'test' } };
  return originalLoad.apply(this, arguments as any);
};

const {
  initTestDb, createApp, startServer, seedOwnerUser, seedManagerUser, seedCategory, seedProduct,
  api, assert, assertEqual, getResults, closeDatabase,
} = require('./helpers/test-setup');
const { orderRoutes } = require('../main/routes/orders');
const { billRoutes } = require('../main/routes/bills');
const { refundRoutes } = require('../main/routes/refunds');
const { settingsRoutes } = require('../main/routes/settings');

async function main() {
  console.log('Item refunds: quantities, restock, window');
  const db = initTestDb();
  // COP has no minor unit, so amount_cents holds whole pesos.
  for (const [key, value] of [['currency', 'COP'], ['country', 'CO']]) {
    db.prepare(`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
                ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, value);
  }
  const { authHeader: ownerAuth } = seedOwnerUser(db);
  const { userId: managerId, authHeader: managerAuth } = seedManagerUser(db);
  seedCategory(db, 'cat-market', 'Mercado');
  seedProduct(db, 'milk', 'cat-market', 'Leche', 5000, { track_inventory: true, stock_quantity: 50 });
  seedProduct(db, 'rice', 'cat-market', 'Arroz', 3000, { track_inventory: true, stock_quantity: 50 });
  seedProduct(db, 'potato', 'cat-market', 'Papa', 3200, {
    track_inventory: true, stock_quantity: 40, sale_unit: 'kg', allow_fractional_quantity: true, weight_precision: 3,
  });

  const app = createApp({
    '/api/orders': orderRoutes,
    '/api/bills': billRoutes,
    '/api/refunds': refundRoutes,
    '/api/settings': settingsRoutes,
  });
  const { baseUrl, server } = await startServer(app);
  const stock = (id: string) => Number((db.prepare('SELECT stock_quantity FROM products WHERE id = ?').get(id) as any).stock_quantity);
  const line = (orderId: number, productId: string) =>
    db.prepare("SELECT * FROM order_items WHERE order_id = ? AND product_id = ? AND status != 'void_adjustment'").get(orderId, productId) as any;
  const refund = (body: Record<string, unknown>) => api(baseUrl, '/api/refunds', {
    method: 'POST', headers: ownerAuth,
    body: { method: 'cash', override_pin: '1234', manager_id: managerId, ...body },
  });

  async function paidSale(items: { product_id: string; quantity: number }[]) {
    const order = await api(baseUrl, '/api/orders', { method: 'POST', headers: ownerAuth, body: { type: 'takeaway', items } });
    const bill = await api(baseUrl, '/api/bills/generate', { method: 'POST', headers: ownerAuth, body: { order_id: order.data.order.id } });
    const paid = await api(baseUrl, `/api/bills/${bill.data.bill.id}/payment`, { method: 'POST', headers: ownerAuth, body: { method: 'cash', amount: null } });
    return { orderId: order.data.order.id as number, bill: paid.data.bill };
  }

  try {
    const sale = await paidSale([{ product_id: 'milk', quantity: 3 }, { product_id: 'rice', quantity: 2 }]);
    const milk = line(sale.orderId, 'milk');
    const rice = line(sale.orderId, 'rice');
    assertEqual(milk.status, 'pending', 'a counter sale leaves its lines pending — no kitchen moved them');
    assertEqual(stock('milk'), 47, 'the sale took 3 bottles of milk out of stock');

    console.log('\n1. Rejected before the PIN (no budget cost)');
    {
      const tooMany = await refund({ bill_id: sale.bill.id, items: [{ order_item_id: milk.id, quantity: 4 }] });
      assertEqual(tooMany.status, 400, 'returning more than was sold is refused');
      const fraction = await refund({ bill_id: sale.bill.id, items: [{ order_item_id: milk.id, quantity: 1.5 }] });
      assertEqual(fraction.status, 400, 'a unit product cannot be returned in fractions');
      const duplicate = await refund({ bill_id: sale.bill.id, items: [{ order_item_id: milk.id, quantity: 1 }, { order_item_id: milk.id, quantity: 1 }] });
      assertEqual(duplicate.status, 400, 'the same line cannot appear twice in one refund');
      const both = await refund({ bill_id: sale.bill.id, order_item_id: milk.id, items: [{ order_item_id: milk.id }] });
      assertEqual(both.status, 400, 'order_item_id and items cannot be combined');
    }

    console.log('\n2. Several lines, one PIN, part of a line, restock chosen per line (budget 1)');
    {
      const result = await refund({
        bill_id: sale.bill.id,
        reason: 'Leche vencida y arroz de más',
        items: [
          { order_item_id: milk.id, quantity: 1, restock: false },
          { order_item_id: rice.id, quantity: 2, restock: true },
        ],
      });
      assertEqual(result.status, 201, 'a refund covering two lines is accepted under one PIN');
      assertEqual(result.data.refunds.length, 2, 'one refund row per line');
      assertEqual(result.data.refunds[0].quantity, 1, 'the milk refund records 1 unit');
      assertEqual(result.data.refunds[0].amount_cents, 5000, '1 bottle = $5.000');
      assertEqual(result.data.refunds[1].amount_cents, 6000, '2 bags of rice = $6.000');
      assertEqual(result.data.bill.payment_status, 'partially_refunded', 'the bill is partially refunded');
      assertEqual(stock('milk'), 47, 'expired milk stays out of stock when restock is off');
      assertEqual(stock('rice'), 50, 'rice goes back on the shelf when restock is on');
      assertEqual(line(sale.orderId, 'milk').status, 'pending', 'a partly returned line stays open');
      assertEqual(line(sale.orderId, 'rice').status, 'refunded', 'a fully returned line becomes refunded');
      const adjustment = db.prepare("SELECT * FROM order_items WHERE order_id = ? AND product_id = 'milk' AND status = 'void_adjustment'").get(sale.orderId) as any;
      assertEqual(adjustment.quantity, 1, 'the reversing row covers only the returned unit');
      assertEqual(adjustment.total, -5000, 'and only its amount');
    }

    console.log('\n3. The rest of the line, then nothing left (budget 2)');
    {
      const rest = await refund({ bill_id: sale.bill.id, items: [{ order_item_id: milk.id, restock: true }] });
      assertEqual(rest.status, 201, 'omitting the quantity returns what is left on the line');
      assertEqual(rest.data.refunds[0].quantity, 2, 'the 2 remaining bottles');
      assertEqual(rest.data.refunds[0].amount_cents, 10000, 'for exactly what they cost');
      assertEqual(rest.data.bill.payment_status, 'refunded', 'the bill is now fully refunded');
      assertEqual(stock('milk'), 49, 'only the 2 restocked bottles came back');
      const again = await refund({ bill_id: sale.bill.id, items: [{ order_item_id: milk.id, quantity: 1 }] });
      assertEqual(again.status, 409, 'a line with nothing left cannot be refunded again');
    }

    console.log('\n4. Part of a weighed line (budget 3)');
    {
      const weighed = await paidSale([{ product_id: 'potato', quantity: 1.25 }]);
      const potato = line(weighed.orderId, 'potato');
      const half = await refund({ bill_id: weighed.bill.id, items: [{ order_item_id: potato.id, quantity: 0.5, restock: true }] });
      assertEqual(half.status, 201, 'half a kilo of a 1.25 kg line can come back');
      assertEqual(half.data.refunds[0].amount_cents, 1600, '0.5 kg × $3.200 = $1.600');
      assert(Math.abs(stock('potato') - 39.25) < 1e-9, `stock goes 38.75 → 39.25 kg (got ${stock('potato')})`);
    }

    console.log('\n5. The owner sets the refund window');
    {
      const byManager = await api(baseUrl, '/api/settings/refund_window_hours', { method: 'PUT', headers: managerAuth, body: { value: '72' } });
      assertEqual(byManager.status, 403, 'a manager cannot change the refund window');
      const invalid = await api(baseUrl, '/api/settings/refund_window_hours', { method: 'PUT', headers: ownerAuth, body: { value: '0' } });
      assertEqual(invalid.status, 400, 'zero hours is refused');
      const saved = await api(baseUrl, '/api/settings/refund_window_hours', { method: 'PUT', headers: ownerAuth, body: { value: '72' } });
      assertEqual(saved.status, 200, 'the owner sets 72 hours');

      const yesterday = await paidSale([{ product_id: 'milk', quantity: 1 }]);
      db.prepare("UPDATE orders SET created_at = datetime('now', '-30 hours') WHERE id = ?").run(yesterday.orderId);
      const ok = await refund({ bill_id: yesterday.bill.id, items: [{ order_item_id: line(yesterday.orderId, 'milk').id }] });
      assertEqual(ok.status, 201, 'a sale from yesterday is refundable within a 72-hour window (budget 4)');

      const lastWeek = await paidSale([{ product_id: 'milk', quantity: 1 }]);
      db.prepare("UPDATE orders SET created_at = datetime('now', '-73 hours') WHERE id = ?").run(lastWeek.orderId);
      const late = await refund({ bill_id: lastWeek.bill.id, items: [{ order_item_id: line(lastWeek.orderId, 'milk').id }] });
      assertEqual(late.status, 409, 'a sale past the window is refused');
    }
  } finally {
    server.close();
    closeDatabase();
    try { fs.rmSync(testDir, { recursive: true }); } catch {}
  }
  const { passed, failed, total } = getResults();
  console.log(`${passed}/${total} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((error: any) => { console.error(error); process.exit(1); });
