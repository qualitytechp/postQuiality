/** Bill-level cash-back and item-level refund processing for paid bills. */
import { getDatabase, getSettingValue, now, parseDbTimestamp, verifyPin } from '../db';
import { invertTaxBreakdown, invertTaxSnapshot, scaleTaxBreakdowns, scaleTaxSnapshots } from './tax';
import { applyStockMovement } from './inventory';
import { ROLE_ACCESS } from '../../shared/role-permissions';
import { getCountryByCode, getCurrencyMinorUnitFactor } from '../countries';

type Database = ReturnType<typeof getDatabase>;

const OWNER_MANAGER_ROLE_PLACEHOLDERS = ROLE_ACCESS.ownerManager.map(() => '?').join(', ');
// A counter sale never goes through the kitchen, so its lines stay 'pending'
// or reach 'served'; once paid, any of these can come back.
const REFUND_ITEM_ELIGIBLE_STATUSES = ['pending', 'preparing', 'ready', 'served'];
const DEFAULT_REFUND_WINDOW_HOURS = 1;
export const MAX_REFUND_WINDOW_HOURS = 24 * 365;
const QUANTITY_EPSILON = 1e-9;
// Terminal item statuses excluded from active order calculations.
export const TERMINAL_ITEM_STATUSES = ['cancelled', 'voided', 'void_adjustment', 'refunded'];

export function getTenantCurrency(db?: Database): string {
  const explicit = db ? (db.prepare("SELECT value FROM settings WHERE key = 'currency'").get() as any)?.value : getSettingValue('currency');
  if (explicit && typeof explicit === 'string' && /^[A-Z]{3}$/.test(explicit)) return explicit;
  const country = (db ? (db.prepare("SELECT value FROM settings WHERE key = 'country'").get() as any)?.value : getSettingValue('country')) || 'IN';
  return getCountryByCode(country)?.currency || 'INR';
}

export interface RefundItemRequest {
  orderItemId: number;
  /** Units to return; omitted means everything still refundable on the line. */
  quantity?: number | null;
  /** Put the returned units back in stock — goods that can be resold. */
  restock?: boolean;
}

export interface RefundRequest {
  billId: string | number;
  orderItemId?: number | null;
  items?: RefundItemRequest[];
  amountCents?: number;
  method?: string;
  reason?: string | null;
  shiftId?: string | null;
  overridePin: string;
  managerId?: string | null;
  createdByUserId: string;
  clientIp: string;
  checkPinRateLimit: (key: string) => boolean;
  idempotencyKey?: string | null;
  requestHash?: string;
}

export interface RefundResult {
  refund: any;
  refunds: any[];
  bill: any;
}

/** How long after the sale a refund is accepted, from the `refund_window_hours` setting. */
export function getRefundWindowHours(db: Database): number {
  const raw = (db.prepare("SELECT value FROM settings WHERE key = 'refund_window_hours'").get() as { value: string } | undefined)?.value;
  const hours = Number(raw);
  return Number.isInteger(hours) && hours >= 1 && hours <= MAX_REFUND_WINDOW_HOURS ? hours : DEFAULT_REFUND_WINDOW_HOURS;
}

interface PlannedItemRefund {
  item: any;
  product: { track_inventory: number } | undefined;
  quantity: number;
  ratio: number;
  final: boolean;
  amountCents: number;
  restock: boolean;
}

/** Units of a line already refunded. Older item refunds carry no quantity and always took the whole line. */
function refundedQuantity(db: Database, item: any): number {
  if (item.status === 'refunded') return Number(item.quantity);
  const row = db.prepare('SELECT COALESCE(SUM(quantity), 0) AS total FROM refunds WHERE order_item_id = ?').get(item.id) as { total: number };
  return Number(row.total || 0);
}

function scaledTaxBreakdown(raw: string | null | undefined, ratio: number, targetTax: number, minorFactor: number): string | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return JSON.stringify(scaleTaxBreakdowns([parsed], ratio, targetTax, minorFactor)[0]);
  } catch {
    return null;
  }
}

function httpError(message: string, statusCode: number): Error {
  return Object.assign(new Error(message), { statusCode });
}

/** Returns the refundable balance for a bill in integer minor units. */
export function getRefundableBalance(db: Database, billId: string | number, currency?: string): {
  paidCents: number;
  refundedCents: number;
  refundableCents: number;
} {
  const effectiveCurrency = currency || getTenantCurrency(db);
  const minorFactor = getCurrencyMinorUnitFactor(effectiveCurrency);
  const bill = db.prepare('SELECT paid_amount FROM bills WHERE id = ?').get(billId) as { paid_amount: number } | undefined;
  const paidCents = Math.round(Number(bill?.paid_amount || 0) * minorFactor);
  const refundedRow = db.prepare('SELECT COALESCE(SUM(amount_cents), 0) AS total FROM refunds WHERE bill_id = ?').get(billId) as { total: number };
  const refundedCents = Number(refundedRow.total || 0);
  return { paidCents, refundedCents, refundableCents: paidCents - refundedCents };
}

function resolveRefundApprover(db: Database, overridePin: string, managerId?: string | null): { id: string } | null {
  if (managerId) {
    const candidate = db.prepare(`SELECT * FROM users WHERE id = ? AND pin_hash IS NOT NULL AND role IN (${OWNER_MANAGER_ROLE_PLACEHOLDERS}) AND is_active = 1`).get(managerId, ...ROLE_ACCESS.ownerManager) as any;
    if (candidate && verifyPin(candidate.pin_hash, overridePin)) return candidate;
  }
  const managers = db.prepare(`SELECT * FROM users WHERE pin_hash IS NOT NULL AND role IN (${OWNER_MANAGER_ROLE_PLACEHOLDERS}) AND is_active = 1`).all(...ROLE_ACCESS.ownerManager) as any[];
  for (const user of managers) {
    if (verifyPin(user.pin_hash, overridePin)) return user;
  }
  return null;
}

/** Validates, authorizes, and persists a refund inside an active transaction. */
export function createRefund(db: Database, req: RefundRequest): RefundResult {
  if (req.idempotencyKey) {
    const prior = db.prepare(`
      SELECT bill_id, request_hash, response_json
      FROM refund_idempotency
      WHERE user_id = ? AND idempotency_key = ?
    `).get(req.createdByUserId, req.idempotencyKey) as { bill_id: string; request_hash: string; response_json: string } | undefined;
    if (prior) {
      if (String(prior.bill_id) !== String(req.billId) || prior.request_hash !== req.requestHash) {
        throw httpError('Idempotency-Key was already used for a different refund request', 409);
      }
      try {
        return JSON.parse(prior.response_json);
      } catch {
        throw httpError('Stored refund response is invalid', 500);
      }
    }
  }

  const bill = db.prepare('SELECT * FROM bills WHERE id = ?').get(req.billId) as any;
  if (!bill) throw httpError('Bill not found', 404);
  const order = db.prepare('SELECT created_at FROM orders WHERE id = ?').get(bill.order_id) as { created_at: string } | undefined;
  if (!order) throw httpError('Order not found', 404);
  const orderCreatedAt = parseDbTimestamp(order.created_at).getTime();
  const windowHours = getRefundWindowHours(db);
  if (!Number.isFinite(orderCreatedAt) || Date.now() - orderCreatedAt > windowHours * 60 * 60 * 1000) {
    throw httpError(`Refund window has expired. Refunds are allowed within ${windowHours} hour(s) of order creation.`, 409);
  }

  const currency = getTenantCurrency(db);
  const minorFactor = getCurrencyMinorUnitFactor(currency);

  const decimals = Math.round(Math.log10(minorFactor));
  const itemRequests: RefundItemRequest[] = req.items?.length
    ? req.items
    : req.orderItemId != null ? [{ orderItemId: req.orderItemId }] : [];
  if (new Set(itemRequests.map((entry) => entry.orderItemId)).size !== itemRequests.length) {
    throw httpError('Each order item can appear only once in a refund', 400);
  }

  const planned: PlannedItemRefund[] = itemRequests.map((entry) => {
    const item = db.prepare('SELECT * FROM order_items WHERE id = ?').get(entry.orderItemId) as any;
    if (!item) throw httpError('Order item not found', 404);
    if (String(item.order_id) !== String(bill.order_id)) {
      throw httpError("Item does not belong to this bill's order", 400);
    }
    if (bill.split_group_id) {
      const allocation = db.prepare(`
        SELECT quantity FROM bill_items WHERE bill_id = ? AND order_item_id = ?
      `).get(bill.id, item.id) as { quantity: number } | undefined;
      if (!allocation) {
        throw httpError('Item is not allocated to this split bill', 400);
      }
      if (Number(allocation.quantity) !== Number(item.quantity)) {
        throw httpError('Partially allocated split items cannot be refunded as a whole item', 409);
      }
    }
    if (!REFUND_ITEM_ELIGIBLE_STATUSES.includes(item.status)) {
      throw httpError('Item is not eligible for refund', 409);
    }

    const lineQuantity = Number(item.quantity);
    const remaining = lineQuantity - refundedQuantity(db, item);
    if (remaining <= QUANTITY_EPSILON) throw httpError('Item is not eligible for refund', 409);
    const quantity = entry.quantity == null ? remaining : Number(entry.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > remaining + QUANTITY_EPSILON) {
      throw httpError('Refund quantity must be greater than zero and no more than what is left on the line', 400);
    }
    const product = db.prepare('SELECT track_inventory, allow_fractional_quantity FROM products WHERE id = ?')
      .get(item.product_id) as { track_inventory: number; allow_fractional_quantity: number } | undefined;
    const final = Math.abs(quantity - remaining) <= QUANTITY_EPSILON;
    if (!final && !product?.allow_fractional_quantity && !Number.isInteger(quantity)) {
      throw httpError('This product is refunded in whole units', 400);
    }
    if (!final && bill.split_group_id) {
      throw httpError('Split checks refund whole lines only', 409);
    }

    const itemCents = Math.round(Number(item.total) * minorFactor);
    const refundedCents = Number((db.prepare('SELECT COALESCE(SUM(amount_cents), 0) AS total FROM refunds WHERE order_item_id = ?')
      .get(item.id) as { total: number }).total || 0);
    // The last part takes whatever is left, so rounding never strands a peso.
    const amountCents = final ? itemCents - refundedCents : Math.round(itemCents * quantity / lineQuantity);
    if (amountCents <= 0) throw httpError('Item is not eligible for refund', 409);
    return {
      item, product, quantity, final,
      ratio: quantity / lineQuantity,
      amountCents,
      restock: entry.restock === true,
    };
  });

  let amountCents = req.amountCents;
  if (planned.length > 0) {
    const itemsCents = planned.reduce((sum, plan) => sum + plan.amountCents, 0);
    if (amountCents !== undefined && amountCents !== itemsCents) {
      throw httpError("Refund amount does not match the item's refundable total", 400);
    }
    amountCents = itemsCents;
  }

  if (amountCents === undefined || !Number.isSafeInteger(amountCents) || amountCents <= 0) {
    throw httpError('Refund amount is required', 400);
  }
  if (!req.method || typeof req.method !== 'string' || req.method.length > 60) {
    throw httpError('Refund method is required', 400);
  }

  const { paidCents, refundedCents, refundableCents } = getRefundableBalance(db, req.billId, currency);
  if (refundableCents <= 0) throw httpError('Bill has nothing left to refund', 400);
  if (amountCents > refundableCents) throw httpError('Refund amount exceeds the refundable balance', 400);

  if (!req.overridePin) {
    throw httpError('Manager PIN required to process a refund', 400);
  }
  const rateLimitKey = `pin:${req.clientIp}:refund`;
  if (!req.checkPinRateLimit(rateLimitKey)) {
    throw httpError('Too many PIN attempts. Try again in 15 minutes.', 429);
  }
  const approver = resolveRefundApprover(db, req.overridePin, req.managerId);
  if (!approver) throw httpError('Invalid manager PIN', 403);

  const timestamp = now();

  const insertRefund = db.prepare(`
    INSERT INTO refunds (bill_id, order_item_id, amount_cents, quantity, method, reason, shift_id, approved_by, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const refundIds: (number | bigint)[] = [];

  for (const plan of planned) {
    const { item, ratio } = plan;
    const whole = ratio === 1;
    const round = (value: number) => Number(value.toFixed(decimals));
    const taxAmount = whole ? Number(item.tax_amount || 0) : round(Number(item.tax_amount || 0) * ratio);
    // Negative void_adjustment row reverses the returned portion while preserving the audit trail.
    const adjustmentResult = db.prepare(`
      INSERT INTO order_items (
        order_id, product_id, product_name, product_sku, unit_price, quantity,
        subtotal, tax_amount, tax_breakdown, tax_snapshot, tax_type, discount_amount, total,
        variant_selection, modifier_selection, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'void_adjustment', ?, ?)
    `).run(
      item.order_id, item.product_id, `Refund: ${item.product_name}`, item.product_sku,
      -item.unit_price, plan.quantity,
      -(whole ? item.subtotal : round(Number(item.subtotal) * ratio)),
      -taxAmount,
      invertTaxBreakdown(whole ? item.tax_breakdown : scaledTaxBreakdown(item.tax_breakdown, ratio, taxAmount, minorFactor)),
      invertTaxSnapshot(whole ? item.tax_snapshot : scaleTaxSnapshots([item.tax_snapshot], ratio, minorFactor)[0]),
      item.tax_type,
      -(whole ? (item.discount_amount || 0) : round(Number(item.discount_amount || 0) * ratio)),
      -plan.amountCents / minorFactor,
      item.variant_selection, item.modifier_selection, timestamp, timestamp,
    );
    if (bill.split_group_id) {
      db.prepare('INSERT INTO bill_items (bill_id, order_item_id, quantity) VALUES (?, ?, ?)')
        .run(bill.id, adjustmentResult.lastInsertRowid, plan.quantity);
    }
    if (plan.final) {
      db.prepare("UPDATE order_items SET status = 'refunded', voided_at = ?, updated_at = ? WHERE id = ?")
        .run(timestamp, timestamp, item.id);
    }

    const refundResult = insertRefund.run(
      req.billId, item.id, plan.amountCents, plan.quantity, req.method, req.reason ?? null,
      req.shiftId ?? null, approver.id, req.createdByUserId, timestamp,
    );
    refundIds.push(refundResult.lastInsertRowid);

    if (plan.restock) restockRefundedItem(db, plan, refundResult.lastInsertRowid, req.createdByUserId);
  }

  if (planned.length === 0) {
    const refundResult = insertRefund.run(
      req.billId, null, amountCents, null, req.method, req.reason ?? null,
      req.shiftId ?? null, approver.id, req.createdByUserId, timestamp,
    );
    refundIds.push(refundResult.lastInsertRowid);
  }

  const newRefundedCents = refundedCents + amountCents;
  const paymentStatus = newRefundedCents >= paidCents ? 'refunded' : 'partially_refunded';
  db.prepare('UPDATE bills SET payment_status = ?, updated_at = ? WHERE id = ?').run(paymentStatus, timestamp, req.billId);

  const refunds = refundIds.map((id) => db.prepare('SELECT * FROM refunds WHERE id = ?').get(id));
  const freshBill = db.prepare('SELECT * FROM bills WHERE id = ?').get(req.billId);
  const result: RefundResult = { refund: refunds[0], refunds, bill: freshBill };

  if (req.idempotencyKey && req.requestHash) {
    db.prepare('INSERT INTO refund_idempotency (user_id, idempotency_key, bill_id, request_hash, response_json, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(req.createdByUserId, req.idempotencyKey, String(req.billId), req.requestHash, JSON.stringify(result), timestamp);
  }

  return result;
}

/**
 * Puts a refunded portion back on the shelf: the product's own stock, or a
 * combo's components, in the share of what the sale actually took out.
 */
function restockRefundedItem(db: Database, plan: PlannedItemRefund, refundId: number | bigint, userId: string): void {
  const { item, ratio } = plan;
  const deducted = Number(item.inventory_deducted_quantity || 0);
  if (plan.product?.track_inventory && deducted > 0) {
    // A sale takes stock out one for one, so a refund puts back what it returns,
    // capped by what this line still has out (earlier restocks already came back).
    const amount = Math.min(deducted, plan.quantity);
    applyStockMovement(db, {
      productId: item.product_id,
      delta: amount,
      reason: 'sale_cancel',
      refType: 'refund',
      refId: refundId,
      note: 'refund',
      userId,
      allowNegative: true,
    });
    db.prepare('UPDATE order_items SET inventory_deducted_quantity = ? WHERE id = ?').run(deducted - amount, item.id);
  }

  const components = db.prepare('SELECT product_id, quantity FROM order_item_components WHERE order_item_id = ?')
    .all(item.id) as { product_id: string; quantity: number }[];
  for (const component of components) {
    const tracked = db.prepare('SELECT track_inventory FROM products WHERE id = ?').get(component.product_id) as { track_inventory: number } | undefined;
    if (!tracked?.track_inventory) continue;
    applyStockMovement(db, {
      productId: component.product_id,
      delta: Number(component.quantity) * ratio,
      reason: 'sale_cancel',
      refType: 'refund',
      refId: refundId,
      note: 'refund combo',
      userId,
      allowNegative: true,
    });
  }
}
