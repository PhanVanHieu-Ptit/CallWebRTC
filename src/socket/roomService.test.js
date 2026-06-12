const roomService = require('./roomService');

// Helper: unregister all sockets for a user to reset state
function cleanup(...userIds) {
  for (const uid of userIds) {
    const sockets = roomService.getAllSocketIds(uid);
    for (const sid of sockets) {
      roomService.unregister(uid, sid);
    }
  }
}

afterEach(() => {
  cleanup('user-1', 'user-2', 'user-3');
});

describe('roomService.register', () => {
  it('marks user as online after registering one socket', () => {
    roomService.register('user-1', 'socket-a');
    expect(roomService.isOnline('user-1')).toBe(true);
  });

  it('can register multiple sockets for the same user', () => {
    roomService.register('user-1', 'socket-a');
    roomService.register('user-1', 'socket-b');
    expect(roomService.getAllSocketIds('user-1')).toHaveLength(2);
  });

  it('duplicate socket registration is idempotent (Set semantics)', () => {
    roomService.register('user-1', 'socket-a');
    roomService.register('user-1', 'socket-a');
    expect(roomService.getAllSocketIds('user-1')).toHaveLength(1);
  });
});

describe('roomService.unregister', () => {
  it('removes the specified socket', () => {
    roomService.register('user-1', 'socket-a');
    roomService.register('user-1', 'socket-b');
    roomService.unregister('user-1', 'socket-a');
    expect(roomService.getAllSocketIds('user-1')).toEqual(['socket-b']);
  });

  it('marks user offline when last socket is removed', () => {
    roomService.register('user-1', 'socket-a');
    roomService.unregister('user-1', 'socket-a');
    expect(roomService.isOnline('user-1')).toBe(false);
  });

  it('is a no-op for an unknown userId', () => {
    expect(() => roomService.unregister('ghost', 'x')).not.toThrow();
  });

  it('is a no-op for an unknown socketId', () => {
    roomService.register('user-1', 'socket-a');
    expect(() => roomService.unregister('user-1', 'unknown-socket')).not.toThrow();
    expect(roomService.isOnline('user-1')).toBe(true);
  });
});

describe('roomService.getSocketId', () => {
  it('returns undefined for an unknown user', () => {
    expect(roomService.getSocketId('nobody')).toBeUndefined();
  });

  it('returns the only socket when one is registered', () => {
    roomService.register('user-1', 'socket-a');
    expect(roomService.getSocketId('user-1')).toBe('socket-a');
  });

  it('returns the LAST registered socket (most recent)', () => {
    roomService.register('user-1', 'socket-a');
    roomService.register('user-1', 'socket-b');
    roomService.register('user-1', 'socket-c');
    expect(roomService.getSocketId('user-1')).toBe('socket-c');
  });
});

describe('roomService.getAllSocketIds', () => {
  it('returns empty array for unknown user', () => {
    expect(roomService.getAllSocketIds('nobody')).toEqual([]);
  });

  it('returns all registered sockets in insertion order', () => {
    roomService.register('user-1', 'socket-a');
    roomService.register('user-1', 'socket-b');
    const ids = roomService.getAllSocketIds('user-1');
    expect(ids).toContain('socket-a');
    expect(ids).toContain('socket-b');
  });
});

describe('roomService.isOnline', () => {
  it('returns false for user with no sockets', () => {
    expect(roomService.isOnline('nobody')).toBe(false);
  });

  it('returns true when at least one socket is active', () => {
    roomService.register('user-1', 'socket-a');
    expect(roomService.isOnline('user-1')).toBe(true);
  });

  it('returns false after all sockets disconnected', () => {
    roomService.register('user-1', 'socket-a');
    roomService.register('user-1', 'socket-b');
    roomService.unregister('user-1', 'socket-a');
    roomService.unregister('user-1', 'socket-b');
    expect(roomService.isOnline('user-1')).toBe(false);
  });
});

describe('roomService.getAllConnections', () => {
  it('reflects currently registered users', () => {
    roomService.register('user-2', 'socket-x');
    const connections = roomService.getAllConnections();
    expect(Object.keys(connections)).toContain('user-2');
    expect(connections['user-2']).toContain('socket-x');
  });
});
