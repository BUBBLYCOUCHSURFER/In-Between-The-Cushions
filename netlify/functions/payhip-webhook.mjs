import { getStore } from '@netlify/blobs';
import {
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
  if (request.method === 'GET') {
    return json({ status: 'online', service: 'In-Between The Cushions Payhip receiver' });
  }
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const apiKey = process.env.PAYHIP_API_KEY;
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
