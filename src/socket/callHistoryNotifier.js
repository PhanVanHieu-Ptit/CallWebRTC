/**
 * callHistoryNotifier — HTTP client that tells the backend API about call
 * lifecycle events so it can persist them to MongoDB.
 *
 * All calls are fire-and-forget: a failure here must NEVER crash the
 * signaling flow, so errors are only logged.
 */

const { BACKEND_API_URL, INTERNAL_API_KEY } = require('../config');

/**
 * Notify the backend of a call event.
 *
 * @param {'start'|'accept'|'reject'|'end'|'miss'} event
 * @param {Record<string, unknown>} data
 * @returns {Promise<Record<string, unknown> | null>} parsed response body, or null on error
 */
async function notifyCallEvent(event, data) {
  try {
    const res = await fetch(`${BACKEND_API_URL}/internal/call-event`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-internal-api-key': INTERNAL_API_KEY,
      },
      body: JSON.stringify({ event, ...data }),
    });

    if (!res.ok) {
      const body = await res.text();
      console.error(`[callHistory] HTTP ${res.status} for event "${event}": ${body}`);
      return null;
    }

    return await res.json();
  } catch (err) {
    console.error(`[callHistory] Failed to notify event "${event}":`, err?.message ?? err);
    return null;
  }
}

module.exports = { notifyCallEvent };
