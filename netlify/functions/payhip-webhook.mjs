import { getStore } from '@netlify/blobs';
import {
  buildSalesReport,
  normalizePayhipEvent,
  verifyPayhipSignature,
} from '../../local/payhip.mjs';
import { persistPayhipEvent } from '../../local/supabase-sales.mjs';

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  },
});

export default async (request) => {
  const url = new URL(request.url);
  const apiKey = process.env.PAYHIP_API_KEY;

  // Signed cleanup: removes one event from Netlify Blobs. Same signature check
  // as every other privileged mode; test data can be removed without support.
  if (request.method === 'DELETE') {
    if (!apiKey) return json({ error: 'Webhook is not configured' }, 503);
    if (!verifyPayhipSignature(request.headers.get('x-payhip-signature'), apiKey)) {
      return json({ error: 'Unauthorized' }, 401);
    }
    const eventKey = url.searchParams.get('key');
    if (!eventKey) return json({ error: 'Missing event key' }, 400);
    try {
      const store = getStore('payhip-events');
      await store.delete(`events/${encodeURIComponent(eventKey)}`);
      return json({ deleted: eventKey });
    } catch {
      return json({ error: 'Delete failed; please retry' }, 500);
    }
  }

  if (request.method === 'GET') {
    if (!url.searchParams.has('report')) {
      return json({ status: 'online', service: 'In-Between The Cushions Payhip receiver' });
    }

    // Sales report for the store manager. Same signature check as incoming
    // webhooks: only a caller that can prove it holds the API key may read it.
    if (!apiKey) return json({ error: 'Webhook is not configured' }, 503);
    if (!verifyPayhipSignature(request.headers.get('x-payhip-signature'), apiKey)) {
      return json({ error: 'Unauthorized' }, 401);
    }

    try {
      const store = getStore('payhip-events');
      const events = [];
      for await (const blob of store.list({ prefix: 'events/', paginate: true })) {
        const key = typeof blob === 'string' ? blob : (blob && blob.key);
        if (!key) continue;
        const fullKey = key.startsWith('events/') ? key : `events/${key}`;
        const event = await store.get(fullKey, { type: 'json', consistency: 'strong' });
        if (event) events.push(event);
      }
      return json({
        status: 'ok',
        service: 'In-Between The Cushions Payhip receiver',
        generatedAt: new Date().toISOString(),
        report: buildSalesReport(events),
      });
    } catch {
      // Non-2xx so a caller retries instead of reading a stale or empty report.
      return json({ error: 'Report failed; please retry' }, 500);
    }
  }

  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  if (!apiKey) return json({ error: 'Webhook is not configured' }, 503);

  const contentLength = Number(request.headers.get('content-length') || 0);
  if (contentLength > 256_000) return json({ error: 'Payload too large' }, 413);

  let payload;
  try { payload = await request.json(); }
  catch { return json({ error: 'Invalid JSON' }, 400); }

  if (!verifyPayhipSignature(payload?.signature, apiKey)) {
    return json({ error: 'Payhip signature verification failed' }, 401);
  }

  let event;
  try { event = normalizePayhipEvent(payload); }
  catch (error) { return json({ error: error.message || 'Invalid Payhip event' }, 400); }

  try {
    // Keep a durable Netlify copy even before the Supabase ledger is configured.
    // onlyIfNew prevents concurrent Payhip retries from overwriting an event.
    const store = getStore('payhip-events');
    const key = `events/${encodeURIComponent(event.eventKey)}`;
    const write = await store.setJSON(key, event, { onlyIfNew: true });
    const duplicate = !write.modified;

    // If Supabase is configured, persist there too. If it fails, return 500 so
    // Payhip retries; the upsert is idempotent and safe on the next delivery.
    const database = await persistPayhipEvent(event);
    return json({ received: true, duplicate, database: database.configured ? 'saved' : 'not_configured' });
  } catch {
    return json({ error: 'Event storage failed; please retry' }, 500);
  }
};
