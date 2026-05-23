/**
 * callTracker — In-memory state of active calls, keyed by roomId.
 *
 * Tracks enough info to reconstruct call history events (callId, parties,
 * start time) so handlers.js can notify the backend without re-querying.
 */

/** @type {Map<string, { callId: string|null, callerId: string, targetUserId: string, callType: string, startTime: Date|null }>} */
const activeCalls = new Map();

const callTracker = {
  /**
   * Begin tracking a new call room.
   * @param {string} roomId
   * @param {{ callId?: string, callerId: string, targetUserId: string, callType: string }} info
   */
  track(roomId, info) {
    activeCalls.set(roomId, {
      callId: info.callId ?? null,
      callerId: info.callerId,
      targetUserId: info.targetUserId,
      callType: info.callType ?? 'video',
      startTime: null,
    });
  },

  /**
   * Get tracked state for a room.
   * @param {string} roomId
   * @returns {{ callId: string|null, callerId: string, targetUserId: string, callType: string, startTime: Date|null } | undefined}
   */
  get(roomId) {
    return activeCalls.get(roomId);
  },

  /**
   * Persist the callId returned by the backend after creating a new record.
   * @param {string} roomId
   * @param {string} callId
   */
  setCallId(roomId, callId) {
    const entry = activeCalls.get(roomId);
    if (entry) entry.callId = callId;
  },

  /**
   * Mark the moment the callee accepted (call becomes 'ongoing').
   * @param {string} roomId
   */
  setStarted(roomId) {
    const entry = activeCalls.get(roomId);
    if (entry) entry.startTime = new Date();
  },

  /**
   * Remove tracking once the call is fully resolved.
   * @param {string} roomId
   */
  clear(roomId) {
    activeCalls.delete(roomId);
  },

  /**
   * Calculate elapsed seconds since the call was accepted.
   * Returns 0 if the call was never accepted or startTime is unknown.
   * @param {string} roomId
   * @returns {number}
   */
  durationSeconds(roomId) {
    const entry = activeCalls.get(roomId);
    if (!entry || !entry.startTime) return 0;
    return Math.max(0, Math.floor((Date.now() - entry.startTime.getTime()) / 1000));
  },
};

module.exports = callTracker;
