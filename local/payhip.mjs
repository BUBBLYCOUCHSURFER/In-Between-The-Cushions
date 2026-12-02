import { createHash, timingSafeEqual } from 'node:crypto';

const ALLOWED_TYPES = new Set(['paid', 'refunded', 'subscription.created', 'subscription.deleted']);

export function expectedPayhipSignature(apiKey) {
  if (!apiKey) throw new Error('PAYHIP_API_KEY is not configured.');
  return createHash('sha256').update(apiKey, 'utf8').digest('hex');
}

export function verifyPayhipSignature(signature, apiKey) {
  if (typeof signature !== 'string' || !apiKey) return false;
  const expected = Buffer.from(expectedPayhipSignature(apiKey), 'hex');
  let supplied;
  try { supplied = Buffer.from(signature, 'hex'); } catch { return false; }
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

// Deliberately retain only store analytics fields. Never persist buyer email, IP,
// product/license keys, or names that could identify a customer.
export function normalizePayhipEvent(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Invalid webhook body.');
  if (!ALLOWED_TYPES.has(payload.type)) throw new Error('Unsupported Payhip event type.');
  if (typeof payload.id !== 'string' && !String(payload.subscription_id || '')) throw new Error('Missing event identifier.');
  const id = String(payload.id || payload.subscription_id);
  const items = Array.isArray(payload.items) ? payload.items.slice(0, 100).map(item => ({
    productId: String(item.product_id || '').slice(0, 80),
    productName: String(item.product_name || 'Unknown product').slice(0, 160),
    quantity: Math.max(1, Math.min(10000, Number.parseInt(item.quantity, 10) || 1)),
  })) : [];
  const cents = value => Number.isFinite(Number(value)) ? Math.max(0, Math.round(Number(value))) : 0;
  const paid = payload.type === 'paid';
  const refunded = payload.type === 'refunded';
  const amountCents = paid ? cents(payload.price) : refunded ? cents(payload.amount_refunded) : 0;
  const feesCents = paid ? cents(payload.payhip_fee) + cents(payload.stripe_fee) : 0;
  const dateSeconds = paid ? Number(payload.date) : refunded ? Number(payload.date_refunded) : Number(payload.date_subscription_started || payload.date_subscription_deleted);
  return {
    eventKey: `${payload.type}:${id}`,
    transactionId: id,
    type: payload.type,
    currency: String(payload.currency || 'USD').slice(0, 3).toUpperCase(),
    amountCents,
    feesCents,
    netCents: paid ? amountCents - feesCents : refunded ? -amountCents : 0,
    fullRefund: refunded && cents(payload.amount_refunded) >= cents(payload.price),
    items,
    occurredAt: Number.isFinite(dateSeconds) && dateSeconds > 0 ? new Date(dateSeconds * 1000).toISOString() : new Date().toISOString(),
    receivedAt: new Date().toISOString(),
  };
}

export function appendPayhipEvent(ledger, event) {
  const events = Array.isArray(ledger?.events) ? ledger.events : [];
  if (events.some(item => item.eventKey === event.eventKey)) return { ledger: { events }, duplicate: true };
  return { ledger: { events: [...events, event].slice(-10000) }, duplicate: false };
}
