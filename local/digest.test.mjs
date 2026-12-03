import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePayhipEvent } from '../local/payhip.mjs';
import { buildSnapshot, diffSnapshots, formatDigest } from '../local/digest.mjs';

const paid = (id, price, items = []) => normalizePayhipEvent({
  type: 'paid', id, price, payhip_fee: 60, stripe_fee: 40, date: 1700000000, items,
});
const refund = (id, price, amount) => normalizePayhipEvent({
  type: 'refunded', id, price, amount_refunded: amount, date_refunded: 1700000100, items: [],
});
const subStarted = (sid) => normalizePayhipEvent({ type: 'subscription.created', subscription_id: sid, date_subscription_started: 1700000200 });
const subDeleted = (sid) => normalizePayhipEvent({ type: 'subscription.deleted', subscription_id: sid, date_subscription_deleted: 1700000300 });

test('first snapshot is a baseline with no alert', () => {
  const snapshot = buildSnapshot([paid('txn_1', 1200, [{ product_id: 'p1', product_name: 'Workshop', quantity: 2 }])]);
  assert.equal(snapshot.counts.paid, 1);
  assert.equal(snapshot.grossCents, 1200);
  assert.equal(snapshot.subscriptions.active, 0);
  assert.deepEqual(snapshot.eventKeys, ['paid:txn_1']);
});

test('no change between identical snapshots produces no alert', () => {
  const events = [paid('txn_1', 1200)];
  const curr = buildSnapshot(events);
  const diff = diffSnapshots(curr, buildSnapshot(events), events);
  assert.equal(diff.changed, false);
});

test('a new paid event triggers a change-only alert with product delta and amounts', () => {
  const prevEvents = [paid('txn_1', 1200, [{ product_id: 'p1', product_name: 'Workshop', quantity: 2 }])];
  const prev = buildSnapshot(prevEvents);
  const events = [...prevEvents, paid('txn_2', 2500, [{ product_id: 'p1', product_name: 'Workshop', quantity: 1 }])];
  const curr = buildSnapshot(events);
  const diff = diffSnapshots(prev, curr, events);
  assert.equal(diff.changed, true);
  assert.deepEqual(diff.fresh.sales.map(e => e.eventKey), ['paid:txn_2']);
  assert.equal(diff.fresh.refunds.length, 0);
  assert.equal(diff.productDeltas[0].units, 1);
  assert.equal(diff.activeSubscriptionsBefore, 0);
  const { subject, digest } = formatDigest(diff, curr, '2026-12-02T15:00:00.000Z');
  assert.match(subject, /1 new sale/);
  assert.match(digest, /gross \$25\.00/);
  assert.match(digest, /Workshop: 1 unit/);
  assert.match(digest, /gross \$37\.00/); // totals: 1200 + 2500
  assert.equal(/@/.test(digest), false); // no email addresses anywhere
});

test('refund and subscription events each trigger a change-only alert', () => {
  const prev = buildSnapshot([]);
  let events = [refund('txn_9', 1000, 1000)];
  let diff = diffSnapshots(prev, buildSnapshot(events), events);
  assert.equal(diff.changed, true);
  assert.equal(diff.fresh.refunds.length, 1);
  assert.equal(diff.fresh.sales.length, 0);

  events = [subStarted('sub_1')];
  diff = diffSnapshots(prev, buildSnapshot(events), events);
  assert.equal(diff.changed, true);
  assert.equal(diff.activeSubscriptionsNow, 1);

  const afterStart = buildSnapshot([subStarted('sub_1')]);
  events = [subStarted('sub_1'), subDeleted('sub_1')];
  diff = diffSnapshots(afterStart, buildSnapshot(events), events);
  assert.equal(diff.changed, true);
  assert.equal(diff.fresh.subscriptionsDeleted.length, 1);
  assert.equal(diff.activeSubscriptionsNow, 0);
});

test('repeat run after a send does not re-alert (deduplication)', () => {
  const events = [paid('txn_1', 1200), subStarted('sub_1')];
  const first = buildSnapshot(events.slice(0, 1));
  const curr = buildSnapshot(events);
  const diff = diffSnapshots(first, curr, events);
  assert.equal(diff.changed, true);
  // Simulate the watermark advancing after a successful send.
  const nextDiff = diffSnapshots(curr, buildSnapshot(events), events);
  assert.equal(nextDiff.changed, false);
});

test('snapshot alone can flag a brand-new product', () => {
  const prev = buildSnapshot([paid('txn_1', 1200, [{ product_id: 'p1', product_name: 'Workshop', quantity: 1 }])]);
  const events = [prev.products[0] && { ...prev }, paid('txn_2', 999, [{ product_id: 'p2', product_name: 'Sticker Pack', quantity: 3 }])];
  const curr = buildSnapshot(events.filter(Boolean));
  const diff = diffSnapshots(prev, curr, events.filter(Boolean));
  assert.equal(diff.changed, true);
  // Only changed products appear: Sticker Pack is new; Workshop's units did not move.
  assert.deepEqual(diff.productDeltas.map(p => p.productName), ['Sticker Pack']);
  assert.equal(diff.productDeltas[0].units, 3);
  assert.equal(diff.productDeltas[0].isNew, true);
});
