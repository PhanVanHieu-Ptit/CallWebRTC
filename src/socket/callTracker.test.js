const callTracker = require('./callTracker');

beforeEach(() => {
  // Clear state between tests by calling clear on any tracked rooms
  // (Module keeps state globally — we reset via the public API)
  callTracker.clear('room-1');
  callTracker.clear('room-2');
  callTracker.clear('unknown-room');
});

describe('callTracker.track', () => {
  it('stores caller, targetUser, and callType', () => {
    callTracker.track('room-1', { callerId: 'user-a', targetUserId: 'user-b', callType: 'audio' });
    const entry = callTracker.get('room-1');
    expect(entry.callerId).toBe('user-a');
    expect(entry.targetUserId).toBe('user-b');
    expect(entry.callType).toBe('audio');
  });

  it('defaults callType to "video" when not provided', () => {
    callTracker.track('room-1', { callerId: 'a', targetUserId: 'b' });
    expect(callTracker.get('room-1').callType).toBe('video');
  });

  it('initializes callId to null', () => {
    callTracker.track('room-1', { callerId: 'a', targetUserId: 'b', callType: 'video' });
    expect(callTracker.get('room-1').callId).toBeNull();
  });

  it('initializes startTime to null', () => {
    callTracker.track('room-1', { callerId: 'a', targetUserId: 'b', callType: 'video' });
    expect(callTracker.get('room-1').startTime).toBeNull();
  });
});

describe('callTracker.get', () => {
  it('returns undefined for an untracked room', () => {
    expect(callTracker.get('never-tracked')).toBeUndefined();
  });

  it('returns the tracked entry', () => {
    callTracker.track('room-1', { callerId: 'a', targetUserId: 'b', callType: 'video' });
    expect(callTracker.get('room-1')).toBeDefined();
  });
});

describe('callTracker.setCallId', () => {
  it('updates callId for a tracked room', () => {
    callTracker.track('room-1', { callerId: 'a', targetUserId: 'b', callType: 'video' });
    callTracker.setCallId('room-1', 'backend-call-id-123');
    expect(callTracker.get('room-1').callId).toBe('backend-call-id-123');
  });

  it('is a no-op for an untracked room (no error thrown)', () => {
    expect(() => callTracker.setCallId('ghost-room', 'some-id')).not.toThrow();
  });
});

describe('callTracker.setStarted', () => {
  it('sets startTime to a Date', () => {
    callTracker.track('room-1', { callerId: 'a', targetUserId: 'b', callType: 'video' });
    const before = Date.now();
    callTracker.setStarted('room-1');
    const entry = callTracker.get('room-1');
    expect(entry.startTime).toBeInstanceOf(Date);
    expect(entry.startTime.getTime()).toBeGreaterThanOrEqual(before);
  });

  it('is a no-op for an untracked room', () => {
    expect(() => callTracker.setStarted('ghost-room')).not.toThrow();
  });
});

describe('callTracker.clear', () => {
  it('removes the entry so get returns undefined', () => {
    callTracker.track('room-1', { callerId: 'a', targetUserId: 'b', callType: 'video' });
    callTracker.clear('room-1');
    expect(callTracker.get('room-1')).toBeUndefined();
  });

  it('does not throw when clearing an already-cleared room', () => {
    expect(() => callTracker.clear('non-existent')).not.toThrow();
  });
});

describe('callTracker.durationSeconds', () => {
  it('returns 0 when room is not tracked', () => {
    expect(callTracker.durationSeconds('ghost')).toBe(0);
  });

  it('returns 0 when startTime has not been set', () => {
    callTracker.track('room-1', { callerId: 'a', targetUserId: 'b', callType: 'video' });
    expect(callTracker.durationSeconds('room-1')).toBe(0);
  });

  it('returns elapsed seconds after setStarted', async () => {
    callTracker.track('room-1', { callerId: 'a', targetUserId: 'b', callType: 'video' });
    callTracker.setStarted('room-1');
    // Simulate 1 second passing by manipulating startTime
    callTracker.get('room-1').startTime = new Date(Date.now() - 2000);
    const duration = callTracker.durationSeconds('room-1');
    expect(duration).toBeGreaterThanOrEqual(2);
  });

  it('is never negative (floor of negative ms = 0)', () => {
    callTracker.track('room-1', { callerId: 'a', targetUserId: 'b', callType: 'video' });
    // Set startTime slightly in the future (clock skew simulation)
    callTracker.get('room-1').startTime = new Date(Date.now() + 5000);
    expect(callTracker.durationSeconds('room-1')).toBe(0);
  });
});
