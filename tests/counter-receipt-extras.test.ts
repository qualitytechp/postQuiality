/**
 * Counter-receipt extras: print-only "billed to" (name + ID), cashier, item
 * count and cash tendered/change. Absent extras must leave every receipt
 * exactly as before; present extras must reach the shared document, the
 * backend classic thermal renderer and the browser receipt.
 *
 * Run: node tests/run-electron-node-test.cjs tests/counter-receipt-extras.test.ts
 */
import path from 'node:path';
import { buildBillDocument, getBlock, type PrintContext, type PrintData } from '../shared/print';
import { renderClassicReceiptViaDocument } from '../main/printers/document-classic';
import { printLabel } from '../main/print/print-labels.generated';

let passed = 0;
let failed = 0;
function assert(label: string, cond: boolean, detail?: string): void {
  if (cond) {
    passed++;
    console.log(`  ✓ ${label}`);
  } else {
    failed++;
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

function loadWebPrint(): any {
  const moduleApi = require('module') as { _resolveFilename: (...args: any[]) => string };
  const original = moduleApi._resolveFilename;
  moduleApi._resolveFilename = function (request: string, ...rest: any[]) {
    let resolved = request;
    if (request === '@countries') resolved = path.resolve(__dirname, '../main/countries.ts');
    else if (request.startsWith('@/')) resolved = path.resolve(__dirname, '../frontend/src', request.slice(2));
    else if (request.startsWith('@print/')) resolved = path.resolve(__dirname, '../shared/print', request.slice('@print/'.length));
    return original.call(this, resolved, ...rest);
  };
  try {
    return {
      webPrint: require('../frontend/src/lib/printer/web-print'),
      i18n: require('../frontend/src/lib/i18n'),
    };
  } finally {
    moduleApi._resolveFilename = original;
  }
}

const context: PrintContext = {
  columns: 42,
  languages: ['es'],
  baseDirection: 'ltr',
  locale: 'es-CO',
  currency: 'COP',
  currencySymbol: '$',
  trimDecimals: true,
  resolveLabel: (conceptId, language) => `${conceptId}[${language}]`,
};

function printData(businessExtra: Partial<PrintData['business']> = {}, payments: PrintData['bill']['payments'] = [{ method: 'cash', amount: 2600 }]): PrintData {
  return {
    isReprint: false,
    order: {
      orderNumber: '9227',
      createdAt: '2026-12-10 15:00:00',
      tableName: '',
      onlinePlatform: '',
      externalOrderId: '',
      items: [
        { productName: 'Leche', quantity: 1, unitPrice: 2600, total: 2600, addons: [], specialInstructions: '' },
      ],
    },
    bill: {
      billNumber: '9227',
      subtotal: 2600,
      discountAmount: 0,
      taxAmount: 0,
      total: 2600,
      taxComponents: [],
      payments,
      pointsEarned: 0,
      pointsRedeemed: 0,
      pointsBalance: null,
    },
    business: {
      name: 'MERKATODO JS', address: 'CR 27 # 19 - 43', phone: '3234994079',
      taxRegistrationNumber: '', taxIdLabel: 'NIT', instagramHandle: '', footerNote: '',
      customerName: '', customerPhone: '',
      showName: true, showAddress: true, showPhone: true, showTaxId: 'never',
      showTaxBreakdown: false, showTableNumber: true, showCustomerName: true, showCustomerPhone: true,
      ...businessExtra,
    },
  };
}

async function run(): Promise<void> {
  console.log('Shared document');
  {
    const plain = buildBillDocument(printData(), context);
    assert('no cashier without cashierName', getBlock(plain, 'document-meta')?.cashier == null);
    assert('no document line without customerDocument', getBlock(plain, 'customer')?.document == null);
    assert('no item count unless requested', getBlock(plain, 'item-table')?.itemCount == null);
    const line = getBlock(plain, 'payments')?.lines[0];
    assert('no tendered/change without snapshot values', line !== undefined && line.tendered === undefined && line.change === undefined);

    const extra = buildBillDocument(printData(
      { customerName: 'Juan Pérez', customerDocument: '1038412492', cashierName: 'Administrador', showItemCount: true },
      [{ method: 'cash', amount: 2600, tendered: 5000, change: 2400 }],
    ), context);
    assert('cashier carried with its label', getBlock(extra, 'document-meta')?.cashier?.name.text === 'Administrador'
      && getBlock(extra, 'document-meta')?.cashier?.label.conceptId === 'print.cashier');
    assert('billed-to document carried', getBlock(extra, 'customer')?.document?.value.text === '1038412492');
    assert('item count equals item rows', getBlock(extra, 'item-table')?.itemCount?.count === 1);
    const cash = getBlock(extra, 'payments')?.lines[0];
    assert('tendered and change carried', cash?.tendered?.amount === 5000 && cash?.change?.amount === 2400);
  }

  console.log('Backend classic thermal renderer');
  {
    const order = { order_number: '9227', created_at: '2026-12-10 15:00:00', items: [{ product_name: 'Leche', quantity: 1, unit_price: 2600, total: 2600, addons: [] }] };
    const bill = { bill_number: '9227', subtotal: 2600, tax_amount: 0, total: 2600, payment_details: JSON.stringify([{ method: 'cash', amount: 2600, tendered_amount: 5000, change_amount: 2400 }]) };
    const business = { name: 'MERKATODO JS', country: 'CO', currency: 'COP', show_customer_name: true, timezone: 'America/Bogota' };
    const opts = { columns: 42, language: 'es', isReprint: false, useUnicode: false, arabicShaping: false, cutMode: 'full' as const };

    const plain = renderClassicReceiptViaDocument(order, bill, business, opts).lines.join('\n');
    assert('plain receipt omits change lines', !plain.includes(printLabel('es', 'print.change')));
    assert('plain receipt omits cashier', !plain.includes(printLabel('es', 'print.cashier')));

    const counter = renderClassicReceiptViaDocument(order, bill, {
      ...business,
      customer_name: 'Juan Perez',
      customer_document: '1038412492',
      cashier_name: 'Administrador',
      show_item_count: true,
      show_cash_change: true,
    }, opts).lines.join('\n');
    assert('prints billed-to name', counter.includes('Juan Perez'));
    assert('prints CC/NIT line', counter.includes(`${printLabel('es', 'print.customerDocument')}: 1038412492`));
    assert('prints cashier line', counter.includes(`${printLabel('es', 'print.cashier')}: Administrador`));
    const asciiItemCountLabel = printLabel('es', 'print.itemCount').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    assert('prints item count', counter.includes(`${asciiItemCountLabel}: 1`));
    assert('prints received and change', counter.includes(printLabel('es', 'print.cashTendered')) && counter.includes(printLabel('es', 'print.change')));
  }

  console.log('Browser receipt');
  {
    const { webPrint, i18n } = loadWebPrint();
    await i18n.loadLocaleMessages('es');
    const tenant = { business_name: 'MERKATODO JS', currency: 'COP', country: 'CO', timezone: 'America/Bogota' };
    const bill = {
      id: 1, order_id: 1, bill_number: '9227', subtotal: 2600, discount_amount: 0, tax_amount: 0, total: 2600,
      payment_details: [{ method: 'cash', amount: 2600, timestamp: '', tendered_amount: 5000, change_amount: 2400 }],
      order: {
        order_number: '9227', created_at: '2026-12-10 15:00:00',
        customer: { name: 'Cliente Guardado', phone: '3001234567' },
        items: [{ product_name: 'Leche', quantity: 1, unit_price: 2600, total: 2600, addons: [] }],
      },
    };
    const plain = webPrint.generateBillHtml(bill, tenant, { language: 'es' });
    assert('browser plain receipt keeps the saved customer', plain.includes('Cliente Guardado'));
    assert('browser plain receipt omits change', !plain.includes('Cambio'));

    const counter = webPrint.generateBillHtml(bill, tenant, {
      language: 'es',
      cashierName: 'Administrador',
      billedTo: { name: 'Juan <b>Pérez</b>', document: '1038412492' },
      showItemCount: true,
      showCashChange: true,
    });
    assert('billed-to name replaces the saved customer', counter.includes('Juan &lt;b&gt;Pérez&lt;/b&gt;') && !counter.includes('Cliente Guardado'));
    assert('billed-to hides the saved customer phone', !counter.includes('3001234567'));
    assert('browser prints CC/NIT', counter.includes('CC/NIT') && counter.includes('1038412492'));
    assert('browser prints cashier', counter.includes('Vendedor') && counter.includes('Administrador'));
    assert('browser prints item count', counter.includes('Artículos: 1'));
    assert('browser prints received and change', counter.includes('Recibido') && counter.includes('Cambio'));
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});

export {};
