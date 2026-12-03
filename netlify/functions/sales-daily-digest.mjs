// Daily change-only sales monitor for the In-Between The Cushions Payhip store.
//
// Runs server-side on a schedule (Netlify Scheduled Functions). It reads the
// same privacy-minimized event store the webhook receiver writes, builds the
// aggregate snapshot with the same code the signed report endpoint uses, and
// emails the store owner ONLY when something actually changed. It never touches
// the Payhip signature path, never fabricates a signature, never exposes the
// report publicly, and never stores or sends buyer personal data.
import { getStore } from '@netlify/blobs';
import { buildSalesReport } from '../../local/payhip.mjs';
import { buildSnapshot, diffSnapshots, formatDigest } from '../../local/digest.mjs';

const SITE_URL = process.env.DIGEST_SITE_URL || 'https://in-between-the-cushions.netlify.app';
const FORM_NAME = 'sales-alert';
const SNAPSHOT_KEY = 'alert-state/last-snapshot.json';
const ALERT_KEY = 'alert-state/last-alert.json';

// 9:00 AM America/Phoenix (MST year-round; Phoenix has no DST). UTC equivalent: 16:00 UTC = '0 16 * * *'.
export const config = { schedule: '0 9 * * * America/Phoenix' };

export default async () => {
  const store = getStore('payhip-events', { consistency: 'strong' });

  const events = [];
  for await (const blob of store.list({ prefix: 'events/', paginate: true })) {
    const key = typeof blob === 'string' ? blob : (blob && blob.key);
    if (!key) continue;
    const fullKey = key.startsWith('events/') ? key : `events/${key}`;
    const event = await store.get(fullKey, { type: 'json', consistency: 'strong' });
    if (event) events.push(event);
  }

  const snapshot = buildSnapshot(events);
  // Cross-check with the report builder the signed endpoint uses, so the
  // monitor and the report can never drift apart on totals.
  const report = buildSalesReport(events);
  if (report.salesCount !== snapshot.counts.paid || report.netCents !== snapshot.netCents) {
    throw new Error(`Digest/report aggregate mismatch: digest paid=${snapshot.counts.paid} net=${snapshot.netCents}, report paid=${report.salesCount} net=${report.netCents}`);
  }

  const prev = await store.get(SNAPSHOT_KEY, { type: 'json', consistency: 'strong' });
  const checkedAt = new Date().toISOString();

  if (!prev) {
    await store.setJSON(SNAPSHOT_KEY, { ...snapshot, savedAt: checkedAt });
    console.log(`[sales-daily-digest] ${checkedAt} baseline snapshot stored (${snapshot.eventKeys.length} events); no alert on first run.`);
    return;
  }

  const diff = diffSnapshots(prev, snapshot, events);
  if (!diff.changed) {
    console.log(`[sales-daily-digest] ${checkedAt} no changes since ${prev.savedAt}; no alert sent.`);
    return;
  }

  const { subject, digest } = formatDigest(diff, snapshot, checkedAt);

  // Deliver through the site's existing free Netlify Forms destination, which
  // emails the store owner's configured address. Aggregate content only.
  const response = await fetch(`${SITE_URL}/`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ 'form-name': FORM_NAME, subject, digest }).toString(),
  });

  if (!response.ok) {
    // Do NOT advance the watermark on a failed send: the next run re-alerts
    // with the cumulative change instead of losing it.
    console.error(`[sales-daily-digest] ${checkedAt} alert send failed (HTTP ${response.status}); watermark NOT advanced, next run retries.`);
    throw new Error(`Digest email delivery failed with HTTP ${response.status}`);
  }

  await store.setJSON(SNAPSHOT_KEY, { ...snapshot, savedAt: checkedAt });
  await store.setJSON(ALERT_KEY, { sentAt: checkedAt, subject, digest });
  console.log(`[sales-daily-digest] ${checkedAt} alert sent: ${subject}`);
};
