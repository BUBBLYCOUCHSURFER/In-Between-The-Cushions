import test from 'node:test';
import assert from 'node:assert/strict';
import { expectedPayhipSignature, verifyPayhipSignature, normalizePayhipEvent, appendPayhipEvent } from '../local/payhip.mjs';

test('verifies Payhip SHA-256 API-key signature', () => {
  const sig = expectedPayhipSignature('example-secret');
  assert.equal(verifyPayhipSignature(sig, 'example-secret'), true);
  assert.equal(verifyPayhipSignature(sig, 'wrong-secret'), false);
  assert.equal(verifyPayhipSignature('not-a-signature', 'example-secret'), false);
});

test('normalizes paid event to privacy-minimized sales record', () => {
  const event = normalizePayhipEvent({ type:'paid', id:'txn_1', email:'buyer@example.com', ip_address:'127.0.0.1', currency:'USD', price:1200, payhip_fee:60, stripe_fee:40, date:1700000000, signature:'x', items:[{product_id:'p1',product_name:'Creator Kit',product_key:'secret-key',quantity:'2'}] });
  assert.equal(event.netCents, 1100);
  assert.equal(event.items[0].quantity, 2);
  assert.equal('email' in event, false);
  assert.equal('ip_address' in event, false);
  assert.equal('product_key' in event.items[0], false);
});

test('deduplicates webhook retries and records refunds as negative net', () => {
  const paid = normalizePayhipEvent({type:'paid',id:'txn_2',price:1000,payhip_fee:50,stripe_fee:30,date:1700000000,items:[]});
  const once = appendPayhipEvent({events:[]}, paid);
  const twice = appendPayhipEvent(once.ledger, paid);
  assert.equal(once.duplicate, false);
  assert.equal(twice.duplicate, true);
  const refund = normalizePayhipEvent({type:'refunded',id:'txn_2',price:1000,amount_refunded:1000,date_refunded:1700000100,items:[]});
  assert.equal(refund.netCents, -1000);
  assert.equal(refund.fullRefund, true);
});
