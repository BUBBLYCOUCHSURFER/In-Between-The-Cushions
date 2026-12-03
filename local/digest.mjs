// Pure, testable change detection for the daily change-only sales digest.
// Reads the same privacy-minimized events the receiver stores; never sees or
// emits buyer data (none is stored). Aggregates only.

const TYPES = ['paid', 'refunded', 'subscription.created', 'subscription.deleted'];
const sum = (arr, key) => arr.reduce((total, e) => total + (Number.isFinite(e?.[key]) ? e[key] : 0), 0);

function productMap(sales) {
  const products = new Map();
  for (const e of sales) {
    for (const item of Array.isArray(e.items) ? e.items : []) {
      const key = item.productId || item.productName || 'Unknown product';
      const entry = products.get(key) || {
        productId: item.productId || null,
        productName: item.productName || 'Unknown product',
        units: 0,
        transactions: 0,
      };
      entry.units += item.quantity || 1;
      entry.transactions += 1;
      products.set(key, entry);
    }
  }
  return [...products.values()].sort((a, b) => b.units - a.units || b.transactions - a.transactions);
}

// Snapshot of the full event store at one moment. eventKeys is the watermark:
// any key missing from the previous snapshot is a new event.
export function buildSnapshot(events) {
  const list = Array.isArray(events) ? events.filter(e => e && typeof e === 'object') : [];
  const byType = { paid: [], refunded: [], 'subscription.created': [], 'subscription.deleted': [] };
  for (const e of list) if (byType[e.type]) byType[e.type].push(e);
  const started = new Set(byType['subscription.created'].map(e => e.transactionId));
  const cancelled = new Set(byType['subscription.deleted'].map(e => e.transactionId));
  const lastEventAt = list.reduce((latest, e) => (e.occurredAt && e.occurredAt > latest ? e.occurredAt : latest), '');
  return {
    eventKeys: [...new Set(list.map(e => String(e.eventKey || '')))].sort(),
    counts: {
      paid: byType.paid.length,
      refunded: byType.refunded.length,
      'subscription.created': byType['subscription.created'].length,
      'subscription.deleted': byType['subscription.deleted'].length,
    },
    grossCents: sum(byType.paid, 'amountCents'),
    feesCents: sum(byType.paid, 'feesCents'),
    netCents: sum(list, 'netCents'),
    refundedCents: sum(byType.refunded, 'amountCents'),
    subscriptions: { started: started.size, cancelled: cancelled.size, active: [...started].filter(id => !cancelled.has(id)).length },
    products: productMap(byType.paid),
    currencies: [...new Set(list.map(e => e.currency).filter(Boolean))].sort(),
    lastEventAt: lastEventAt || null,
  };
}

// events is the raw event list behind curr; it supplies the rows behind the
// fresh event keys so the digest can state the new amounts.
export function diffSnapshots(prev, curr, events) {
  const prevKeys = new Set(Array.isArray(prev?.eventKeys) ? prev.eventKeys : []);
  const rowsByType = { paid: [], refunded: [], 'subscription.created': [], 'subscription.deleted': [] };
  for (const e of (Array.isArray(events) ? events : [])) {
    const key = String(e?.eventKey || '');
    if (key && !prevKeys.has(key) && rowsByType[e.type]) rowsByType[e.type].push(e);
  }
  const changed = TYPES.some(type => rowsByType[type].length > 0);
  const prevProducts = new Map((prev?.products || []).map(p => [p.productId || p.productName || 'Unknown product', p]));
  const productDeltas = [];
  for (const product of curr.products || []) {
    const key = product.productId || product.productName || 'Unknown product';
    const before = prevProducts.get(key);
    const units = product.units - (before ? before.units : 0);
    const transactions = product.transactions - (before ? before.transactions : 0);
    if (units > 0 || transactions > 0 || !before) {
      productDeltas.push({ productName: product.productName, units, transactions, isNew: !before });
    }
  }
  return {
    changed,
    fresh: {
      sales: rowsByType.paid,
      refunds: rowsByType.refunded,
      subscriptionsStarted: rowsByType['subscription.created'],
      subscriptionsDeleted: rowsByType['subscription.deleted'],
    },
    productDeltas,
    activeSubscriptionsBefore: prev ? prev.subscriptions.active : null,
    activeSubscriptionsNow: curr.subscriptions.active,
    totals: curr,
  };
}

const money = (cents, currencies) => {
  const code = currencies && currencies.length === 1 && currencies[0] !== 'USD' ? `${currencies[0]} ` : '$';
  return `${code}${(cents / 100).toFixed(2)}`;
};

// Concise, aggregate-only digest text. No buyer names, emails, IPs, addresses,
// or license keys exist in this data, and none would be included if they did.
export function formatDigest(diff, curr, checkedAtIso) {
  const c = curr.currencies;
  const { sales, refunds, subscriptionsStarted, subscriptionsDeleted } = diff.fresh;
  const parts = [];
  if (sales.length) parts.push(`${sales.length} new sale${sales.length === 1 ? '' : 's'}`);
  if (refunds.length) parts.push(`${refunds.length} refund${refunds.length === 1 ? '' : 's'}`);
  if (subscriptionsStarted.length) parts.push(`${subscriptionsStarted.length} subscription start${subscriptionsStarted.length === 1 ? '' : 's'}`);
  if (subscriptionsDeleted.length) parts.push(`${subscriptionsDeleted.length} subscription end${subscriptionsDeleted.length === 1 ? '' : 's'}`);
  const subject = `In-Between The Cushions daily digest: ${parts.join(', ')}`;
  const lines = [`Change detected at ${checkedAtIso}`, ''];
  if (sales.length) {
    lines.push(`New sales: ${sales.length}, gross ${money(sum(sales, 'amountCents'), c)}, net ${money(sum(sales, 'netCents'), c)}`);
    for (const p of diff.productDeltas) {
      lines.push(`  ${p.productName}: ${p.units} unit${p.units === 1 ? '' : 's'}${p.isNew ? ' (first sale)' : ''}`);
    }
  }
  if (refunds.length) lines.push(`New refunds: ${refunds.length}, refunded ${money(sum(refunds, 'amountCents'), c)}`);
  if (subscriptionsStarted.length) lines.push(`Subscriptions started: ${subscriptionsStarted.length}`);
  if (subscriptionsDeleted.length) lines.push(`Subscriptions ended: ${subscriptionsDeleted.length}`);
  if (diff.activeSubscriptionsBefore !== diff.activeSubscriptionsNow) {
    lines.push(`Active subscriptions: ${diff.activeSubscriptionsBefore} -> ${diff.activeSubscriptionsNow}`);
  }
  lines.push('', 'Store totals so far:');
  lines.push(`  Sales: ${curr.counts.paid}, gross ${money(curr.grossCents, c)}, net ${money(curr.netCents, c)}`);
  lines.push(`  Refunds: ${curr.counts.refunded} (${money(curr.refundedCents, c)})`);
  lines.push(`  Active subscriptions: ${curr.subscriptions.active}`);
  for (const p of curr.products) lines.push(`  ${p.productName}: ${p.units} units, ${p.transactions} transaction${p.transactions === 1 ? '' : 's'}`);
  lines.push('', 'Aggregate counts and amounts only; buyer details are never stored or sent.');
  return { subject, digest: lines.join('\n') };
}
