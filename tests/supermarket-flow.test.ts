/**
 * Supermarket day, end to end through the real route table.
 *
 * Covers what a counter store needs before going live: business name and NIT
 * configurable, a mandatory register opening before any sale or payment, a
 * product priced per kilo whose price change applies to the next sale,
 * fractional stock deduction, a credit sale (fiado) collected later, the sales
 * history, and the closing that locks selling again.
 *
 * Usage: node tests/run-electron-node-test.cjs tests/supermarket-flow.test.ts
 */

const Module = require('module');
const originalLoad = Module._load;
const fs = require('fs');
const os = require('os');
const path = require('path');
const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flo-supermarket-flow-'));
Module._load = function (request: string) {
  if (request === 'electron') return { app: { isPackaged: true, getPath: () => testDir, getVersion: () => 'test' } };
  return originalLoad.apply(this, arguments as any);
};

const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const {
  initTestDb, createApp, startServer, seedOwnerUser, seedManagerUser, seedCategory,
  seedCustomer, api, assertEqual, assert, getResults, resetCounters, closeDatabase,
} = require('./helpers/test-setup');
const { registerRoutes } = require('../main/routes/index');
const { now, localDateInTimezone } = require('../main/db');
const { MODULE_SETTING_KEY } = require('../shared/modules');

// COP has no minor unit in FloCafe, so *_cents fields hold whole pesos.
function assertClose(actual: number, expected: number, message: string) {
  assert(Math.abs(Number(actual) - expected) < 0.001, `${message} (expected ${expected}, got ${actual})`);
}

async function main() {
  console.log('Supermarket flow');
  console.log('='.repeat(60));
  resetCounters();

  const db = initTestDb();
  const setSetting = db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  );
  setSetting.run('timezone', 'America/Bogota', now());
  setSetting.run(MODULE_SETTING_KEY.receivables, 'true', now());

  const owner = seedOwnerUser(db).authHeader;
  const manager = seedManagerUser(db).authHeader;
  const { getJWTSecret } = require('../main/routes/auth');
  db.prepare(`INSERT INTO users (id, name, email, password, role, is_active, created_at, updated_at)
              VALUES ('cashier-sm', 'Cajera', 'cashier-sm@test.local', ?, 'cashier', 1, ?, ?)`)
    .run(bcrypt.hashSync('x', 4), now(), now());
  const cashier = {
    Authorization: `Bearer ${jwt.sign({ userId: 'cashier-sm', email: 'cashier-sm@test.local', role: 'cashier' }, getJWTSecret(), { expiresIn: '1h' })}`,
  };
  seedCategory(db, 'cat-fruver', 'Fruver');
  seedCustomer(db, 'cust-fiado', 'Doña Rosa', '3001234567');

  const app = createApp({});
  registerRoutes(app);
  const { baseUrl, server } = await startServer(app);
  const businessDate = localDateInTimezone(new Date(), 'America/Bogota');

  try {
    console.log('\n1. Business name and NIT are configurable');
    {
      const saved = await api(baseUrl, '/api/settings/business', {
        method: 'PUT', headers: owner,
        body: {
          business_name: 'Supermercado La Economía', country: 'CO', currency: 'COP',
          timezone: 'America/Bogota', tax_registration_number: '900123456-7',
        },
      });
      assertEqual(saved.status, 200, 'the owner saves name and NIT');
      const read = await api(baseUrl, '/api/settings/business', { headers: cashier });
      assertEqual(read.data.business_name, 'Supermercado La Economía', 'the name is read back');
      assertEqual(read.data.tax_registration_number, '900123456-7', 'the NIT is read back');

      const renamed = await api(baseUrl, '/api/settings/business', {
        method: 'PUT', headers: owner, body: { business_name: 'Droguería San José', tax_registration_number: '800765432-1' },
      });
      assertEqual(renamed.status, 200, 'another business can reuse the install by renaming it');
      assertEqual(renamed.data.business_name, 'Droguería San José', 'the new name sticks');
      assertEqual(renamed.data.tax_registration_number, '800765432-1', 'and so does the new NIT');
    }

    console.log('\n2. Mandatory register: only the owner turns it on');
    {
      const byManager = await api(baseUrl, '/api/settings/cash_session_required', { method: 'PUT', headers: manager, body: { value: 'false' } });
      assertEqual(byManager.status, 403, 'a manager cannot change the requirement');
      const bad = await api(baseUrl, '/api/settings/cash_session_required', { method: 'PUT', headers: owner, body: { value: 'yes' } });
      assertEqual(bad.status, 400, 'a non-boolean value is refused');
      const on = await api(baseUrl, '/api/settings/cash_session_required', { method: 'PUT', headers: owner, body: { value: 'true' } });
      assertEqual(on.status, 200, 'the owner turns it on');
      const current = await api(baseUrl, '/api/cash-sessions/current', { headers: cashier });
      assertEqual(current.data.required, true, 'the POS learns the register is mandatory');
      assertEqual(current.data.session, null, 'and that none is open');
    }

    console.log('\n3. Product sold per kilo');
    let productId = '';
    {
      const created = await api(baseUrl, '/api/products', {
        method: 'POST', headers: owner,
        body: {
          name: 'Tomate chonto', category_id: 'cat-fruver', price: 4000, sku: '00042',
          sale_unit: 'kg', allow_fractional_quantity: true, weight_precision: 3,
          track_inventory: true, stock_quantity: 20,
        },
      });
      assertEqual(created.status, 201, 'a per-kilo product is created');
      productId = created.data.product.id;
      assertEqual(created.data.product.sale_unit, 'kg', 'sold by kg');
    }

    console.log('\n4. No sale without an open register');
    {
      const blocked = await api(baseUrl, '/api/orders', {
        method: 'POST', headers: cashier,
        body: { type: 'takeaway', items: [{ product_id: productId, quantity: 1.5 }] },
      });
      assertEqual(blocked.status, 409, 'creating a sale is refused');
      assertEqual(blocked.data.code, 'CASH_SESSION_REQUIRED', 'with a code the POS recognises');
      const stock = db.prepare('SELECT stock_quantity FROM products WHERE id = ?').get(productId).stock_quantity;
      assertClose(stock, 20, 'the refused sale did not touch stock');
      const refund = await api(baseUrl, '/api/refunds', { method: 'POST', headers: owner, body: {} });
      assertEqual(refund.status, 409, 'refunds are blocked too');
    }

    console.log('\n5. Open the register, then sell 1.5 kg');
    let firstOrderId = 0;
    {
      const opened = await api(baseUrl, '/api/cash-sessions', { method: 'POST', headers: cashier, body: { opening_float_cents: 200000 } });
      assertEqual(opened.status, 201, 'the cashier opens the register with a $200.000 float');
      const sale = await api(baseUrl, '/api/orders', {
        method: 'POST', headers: cashier,
        body: { type: 'takeaway', items: [{ product_id: productId, quantity: 1.5 }] },
      });
      assertEqual(sale.status, 201, 'the sale goes through');
      firstOrderId = sale.data.order.id;
      assertClose(sale.data.order.total, 6000, '1.5 kg × $4.000/kg = $6.000');
      const stock = db.prepare('SELECT stock_quantity FROM products WHERE id = ?').get(productId).stock_quantity;
      assertClose(stock, 18.5, 'stock drops by the weight sold (20 → 18.5 kg)');

      const bill = await api(baseUrl, '/api/bills/generate', { method: 'POST', headers: cashier, body: { order_id: firstOrderId } });
      assertEqual(bill.status < 300, true, 'the bill is generated');
      const paid = await api(baseUrl, `/api/bills/${bill.data.bill.id}/payment`, { method: 'POST', headers: cashier, body: { method: 'cash' } });
      assertEqual(paid.status, 200, 'and paid in cash');
      assertEqual(paid.data.bill.payment_status, 'paid', 'the bill is settled');
    }

    console.log('\n6. A price change applies to the very next sale');
    {
      const updated = await api(baseUrl, `/api/products/${productId}`, { method: 'PUT', headers: owner, body: { price: 4500 } });
      assertEqual(updated.status, 200, 'the price per kilo is adjusted');
      const sale = await api(baseUrl, '/api/orders', {
        method: 'POST', headers: cashier,
        body: { type: 'takeaway', items: [{ product_id: productId, quantity: 0.75, price: 1 }] },
      });
      assertEqual(sale.status, 201, 'the next sale goes through');
      assertClose(sale.data.order.total, 3375, '0.75 kg × $4.500/kg = $3.375, ignoring any client-sent price');
      const old = db.prepare('SELECT total FROM orders WHERE id = ?').get(firstOrderId).total;
      assertClose(old, 6000, 'the earlier sale keeps its original price');

      console.log('\n7. Credit sale (fiado) collected later');
      const bill = await api(baseUrl, '/api/bills/generate', { method: 'POST', headers: cashier, body: { order_id: sale.data.order.id } });
      const credited = await api(baseUrl, `/api/bills/${bill.data.bill.id}/credit`, { method: 'POST', headers: cashier, body: { customer_id: 'cust-fiado' } });
      assertEqual(credited.status, 200, 'the sale is recorded on credit for the customer');
      const owed = await api(baseUrl, '/api/receivables', { headers: owner });
      const row = owed.data.receivables.find((r: any) => r.bill_id === bill.data.bill.id);
      assert(!!row, 'it appears in the receivables list');
      assertClose(row?.balance, 3400, 'for the full amount, rounded to the nearest $50 coin');
      const abono = await api(baseUrl, `/api/bills/${bill.data.bill.id}/payment`, { method: 'POST', headers: cashier, body: { method: 'cash', amount: '1375' } });
      assertEqual(abono.status, 200, 'a partial payment is accepted');
      assertClose(Number(abono.data.bill.balance), 2025, 'leaving $2.025 owed');
    }

    // Register windows have one-second resolution; step past the last payment.
    await new Promise((resolve) => setTimeout(resolve, 1100));

    console.log('\n8. Sales history');
    {
      const list = await api(baseUrl, '/api/orders', { headers: owner });
      assertEqual(list.status, 200, 'the history is readable');
      assertEqual((list.data.orders || []).length, 2, 'both sales are listed');
      const day = await api(baseUrl, `/api/reports/x-report/bills?date=${businessDate}`, { headers: owner });
      assertEqual(day.status, 200, 'the day register is readable');
      const paidBill = (day.data.bills || [])[0];
      assert(!!paidBill, 'the paid sale appears in the day register, in store-local days');
      assertEqual(paidBill?.items?.[0]?.saleUnit, 'kg', 'with its unit of sale');
      assertClose(paidBill?.items?.[0]?.quantity, 1.5, 'and its weight');
    }

    console.log('\n9. Closing locks selling again');
    {
      const closed = await api(baseUrl, '/api/cash-closures', {
        method: 'POST', headers: owner,
        body: { business_date: businessDate, opening_float_cents: 0, counted_cash_cents: 200000 + 6000 + 1375 },
      });
      if (closed.status !== 201) console.error('    closure response:', closed.data);
      assertEqual(closed.status, 201, 'the owner closes the register');
      assertEqual(closed.data.zReport?.expected_cash_cents, 200000 + 6000 + 1375, 'expected cash = float + cash sale + abono');
      assertEqual(closed.data.zReport?.variance_cents, 0, 'no variance');
      const after = await api(baseUrl, '/api/orders', {
        method: 'POST', headers: cashier,
        body: { type: 'takeaway', items: [{ product_id: productId, quantity: 1 }] },
      });
      assertEqual(after.status, 409, 'after closing, no sale until the register is reopened');
    }

    console.log('\n10. Turning the requirement off restores free selling');
    {
      await api(baseUrl, '/api/settings/cash_session_required', { method: 'PUT', headers: owner, body: { value: 'false' } });
      const free = await api(baseUrl, '/api/orders', {
        method: 'POST', headers: cashier,
        body: { type: 'takeaway', items: [{ product_id: productId, quantity: 1 }] },
      });
      assertEqual(free.status, 201, 'selling without a register works when not required');
    }
  } finally {
    server.close();
    closeDatabase();
  }

  const { passed, failed } = getResults();
  console.log(`\n${'='.repeat(60)}\n${passed}/${passed + failed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
