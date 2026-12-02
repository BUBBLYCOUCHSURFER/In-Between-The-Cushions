/** Persist a normalized, privacy-minimized Payhip event to Supabase PostgREST.
 * Uses the Supabase secret key only in a server-side environment variable.
 */
export async function persistPayhipEvent(event, env = process.env, fetchImpl = fetch) {
  const supabaseUrl = env.SUPABASE_URL;
  const secretKey = env.SUPABASE_SECRET_KEY;
  if (!supabaseUrl || !secretKey) return { configured: false, duplicate: false };

  const base = String(supabaseUrl).replace(/\/+$/, '');
  const row = {
    event_key: event.eventKey,
    transaction_id: event.transactionId,
    event_type: event.type,
    currency: event.currency,
    amount_cents: event.amountCents,
    fees_cents: event.feesCents,
    net_cents: event.netCents,
    full_refund: event.fullRefund,
    items: event.items,
    occurred_at: event.occurredAt,
    received_at: event.receivedAt,
  };

  const response = await fetchImpl(`${base}/rest/v1/payhip_events?on_conflict=event_key`, {
    method: 'POST',
    headers: {
      apikey: secretKey,
      'content-type': 'application/json',
      Prefer: 'resolution=ignore-duplicates,return=minimal',
    },
    body: JSON.stringify(row),
  });

  if (!response.ok) {
    const detail = (await response.text()).slice(0, 500);
    throw new Error(`Supabase sales write failed (${response.status}): ${detail}`);
  }
  return { configured: true, duplicate: false };
}
