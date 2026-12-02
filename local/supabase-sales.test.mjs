import test from 'node:test';
import assert from 'node:assert/strict';
import { persistPayhipEvent } from '../local/supabase-sales.mjs';

const event = {
  eventKey: 'paid:txn_1', transactionId: 'txn_1', type: 'paid', currency: 'USD',
  amountCents: 1000, feesCents: 100, netCents: 900, fullRefund: false,
  items: [{ productId: 'p1', productName: 'Creator Kit', quantity: 1 }],
  occurredAt: '2026-12-02T12:00:00.000Z', receivedAt: '2026-12-02T12:01:00.000Z',
};

test('does not attempt Supabase writes when not configured', async () => {
  const result = await persistPayhipEvent(event, {}, async () => { throw new Error('must not call'); });
  assert.deepEqual(result, { configured: false, duplicate: false });
});

test('writes minimized event with secret key only in apikey header', async () => {
  let captured;
  const result = await persistPayhipEvent(event, {
    SUPABASE_URL: 'https://example.supabase.co/', SUPABASE_SECRET_KEY: 'server-secret',
  }, async (url, options) => {
    captured = { url, options };
    return new Response(null, { status: 201 });
  });
  assert.equal(result.configured, true);
  assert.equal(captured.url, 'https://example.supabase.co/rest/v1/payhip_events?on_conflict=event_key');
  assert.equal(captured.options.headers.apikey, 'server-secret');
  assert.equal('Authorization' in captured.options.headers, false);
  const body = JSON.parse(captured.options.body);
  assert.equal(body.event_key, 'paid:txn_1');
  assert.equal('email' in body, false);
});

test('surfaces Supabase failures for webhook retry', async () => {
  await assert.rejects(() => persistPayhipEvent(event, {
    SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SECRET_KEY: 'server-secret',
  }, async () => new Response('database unavailable', { status: 503 })), /503/);
});
