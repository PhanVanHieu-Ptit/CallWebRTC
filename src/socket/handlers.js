/**
 * handlers.js — Core Socket.io event handlers for the WebRTC signaling service.
 *
 * Event flow:
 *
 *  Caller                    rtc-service                 Callee
 *  ───────                   ──────────                  ──────
 *  start-call ─────────────► route to callee ──────────► incoming-call (with offer)
 *                            (joined same room)
 *  ◄─────────────────────── call-answered ◄────────────── accept-call (with answer)
 *  ice-candidate ──────────► route to other peer ────────► ice-candidate
 *  end-call ───────────────► notify remote ─────────────► call-ended
 *
 *  Callee can also:
 *  reject-call ────────────► notify caller ─────────────► call-rejected
 */

const {
  JOIN_ROOM,
  LEAVE_ROOM,
  PEER_JOINED,
  PEER_LEFT,
  START_CALL,
  ACCEPT_CALL,
  REJECT_CALL,
  END_CALL,
  INCOMING_CALL,
  CALL_ANSWERED,
  CALL_REJECTED,
  CALL_ENDED,
  CALL_ERROR,
  ICE_CANDIDATE,
  SIGNAL,
  MEDIA_TOGGLE,
  MEDIA_STATE,
} = require("./events");

const roomService = require("./roomService");
const callTracker = require("./callTracker");
const { notifyCallEvent } = require("./callHistoryNotifier");

/**
 * Register all socket event handlers.
 * @param {import('socket.io').Server} io
 * @param {import('socket.io').Socket} socket
 */
module.exports = (io, socket) => {
  // The userId is set by the JWT auth middleware
  const userId = socket.user?.id || socket.user?.sub || socket.user?.userId;

  if (!userId) {
    console.error(
      `[RTC] Connected socket ${socket.id} has no userId — disconnecting`,
    );
    socket.disconnect(true);
    return;
  }

  console.log(`[RTC] User connected: ${userId} (socket: ${socket.id})`);

  // Register this socket for the user (supports multiple devices)
  roomService.register(userId, socket.id);

  // Join a personal room so backend / rtc-service can send targeted notifications
  socket.join(`user:${userId}`);

  console.log(`[RTC] user:${userId} room has sockets:`, [
    ...(io.sockets.adapter.rooms.get(`user:${userId}`) ?? []),
  ]);

  // ── Generic room management (for mesh group calls) ──────────────────────

  socket.on(JOIN_ROOM, (payload) => {
    const roomId = typeof payload === "string" ? payload : payload?.roomId;
    if (!roomId) return;
    socket.join(roomId);
    socket.currentRoom = roomId;
    socket.to(roomId).emit(PEER_JOINED, { peerId: socket.id, userId });
    console.log(`[RTC] ${userId} joined room ${roomId}`);
  });

  socket.on(LEAVE_ROOM, () => {
    const roomId = socket.currentRoom;
    if (roomId) {
      socket.leave(roomId);
      socket.to(roomId).emit(PEER_LEFT, { peerId: socket.id, userId });
      delete socket.currentRoom;
    }
  });

  // ── Call initiation ─────────────────────────────────────────────────────
  /**
   * Emitted by the CALLER.
   * Payload: { targetUserId, roomId, callerName, offer: RTCSessionDescriptionInit }
   *
   * 1. Caller joins the call room.
   * 2. We look up the callee's socket ID.
   * 3. We forward the offer to the callee as 'incoming-call'.
   */
  socket.on(START_CALL, (payload) => {
    const { targetUserId, roomId, callerName, offer } = payload ?? {};

    if (!targetUserId || !roomId || !offer) {
      socket.emit(CALL_ERROR, {
        code: "INVALID_PAYLOAD",
        message: "targetUserId, roomId and offer are required",
      });
      return;
    }

    console.log(
      `[RTC] ${userId} → start-call → ${targetUserId} (room: ${roomId})`,
    );

    // Caller joins their own room
    socket.join(roomId);
    socket.currentRoom = roomId;

    // Check if callee is online (any tab/device)
    if (!roomService.isOnline(targetUserId)) {
      socket.emit(CALL_ERROR, {
        code: "USER_OFFLINE",
        message: "The user you are calling is offline",
      });
      return;
    }

    // Forward to ALL callee sockets (all tabs/devices) via personal room
    io.to(`user:${targetUserId}`).emit(INCOMING_CALL, {
      callId: payload.callId,
      callerId: userId,
      callerName: callerName || userId,
      roomId,
      offer,
      callType,
    });

    // Auto-timeout: if callee doesn't answer within 30s, notify caller
    const timeout = setTimeout(() => {
      const roomMembers = io.sockets.adapter.rooms.get(roomId);
      const calleeJoined = roomService
        .getAllSocketIds(targetUserId)
        .some((sid) => roomMembers?.has(sid));
      if (!calleeJoined) {
        socket.emit(CALL_REJECTED, { reason: "timeout" });
        io.to(`user:${targetUserId}`).emit(CALL_ENDED, {
          endedBy: "system",
          reason: "timeout",
        });

        // Persist missed status
        const callInfo = callTracker.get(roomId);
        if (callInfo?.callId) {
          void notifyCallEvent("miss", { callId: callInfo.callId });
        }
        callTracker.clear(roomId);
      }
    }, 30_000);

    // Clear timeout if callee joins the room (accepts)
    socket._callTimeout = timeout;
  };);

  // ── Call acceptance ─────────────────────────────────────────────────────
  /**
   * Emitted by the CALLEE.
   * Payload: { callerId, roomId, answer: RTCSessionDescriptionInit }
   *
   * 1. Callee joins the call room to receive trickle ICE.
   * 2. Forward the answer to the caller as 'call-answered'.
   */
  socket.on(ACCEPT_CALL, async (payload) => {
    const { callerId, roomId, answer } = payload ?? {};

    if (!callerId || !roomId || !answer) {
      socket.emit(CALL_ERROR, {
        code: "INVALID_PAYLOAD",
        message: "callerId, roomId and answer are required",
      });
      return;
    }

    console.log(`[RTC] ${userId} → accept-call (room: ${roomId})`);

    // Callee joins the room
    socket.join(roomId);
    socket.currentRoom = roomId;

    // Forward answer to ALL caller sockets
    io.to(`user:${callerId}`).emit(CALL_ANSWERED, { answer });

    // Clear call timeout since callee answered
    for (const sid of roomService.getAllSocketIds(callerId)) {
      const callerSocket = io.sockets.sockets.get(sid);
      if (callerSocket?._callTimeout) {
        clearTimeout(callerSocket._callTimeout);
        delete callerSocket._callTimeout;
      }
    }
  };);

  // ── Call rejection ──────────────────────────────────────────────────────
  /**
   * Emitted by the CALLEE who doesn't want to answer.
   * Payload: { callerId, roomId }
   */
  socket.on(REJECT_CALL, (payload) => {
    const { callerId, roomId } = payload ?? {};

    if (!callerId || !roomId) return;

    console.log(`[RTC] ${userId} → reject-call (caller: ${callerId})`);

    // Notify ALL caller sockets
    io.to(`user:${callerId}`).emit(CALL_REJECTED, { reason: "declined" });

    // Clear call timeout since callee responded
    for (const sid of roomService.getAllSocketIds(callerId)) {
      const callerSocket = io.sockets.sockets.get(sid);
      if (callerSocket?._callTimeout) {
        clearTimeout(callerSocket._callTimeout);
        delete callerSocket._callTimeout;
      }
    }
  };);

  // ── Call termination ────────────────────────────────────────────────────
  /**
   * Emitted by either party to end the call.
   * Payload: { roomId }
   */
  socket.on(END_CALL, (payload) => {
    const { roomId } = payload ?? {};

    if (!roomId) return;

    console.log(`[RTC] ${userId} → end-call (room: ${roomId})`);

    // Persist ended status with duration
    const endCallInfo = callTracker.get(roomId);
    if (endCallInfo?.callId) {
      const duration = callTracker.durationSeconds(roomId);
      void notifyCallEvent("end", { callId: endCallInfo.callId, endedBy: userId, duration });
    }
    callTracker.clear(roomId);

    // Notify all other participants in the room
    socket.to(roomId).emit(CALL_ENDED, { endedBy: userId });

    // Leave the room
    socket.leave(roomId);
    if (socket.currentRoom === roomId) {
      delete socket.currentRoom;
    }
  });

  // ── ICE candidate trickle ───────────────────────────────────────────────
  /**
   * Relay ICE candidates within the call room.
   * Payload: { roomId, candidate: RTCIceCandidateInit }
   */
  socket.on(ICE_CANDIDATE, (payload) => {
    const { roomId, candidate } = payload ?? {};

    if (!roomId || !candidate) return;

    // Broadcast to everyone else in the room
    socket.to(roomId).emit(ICE_CANDIDATE, { candidate });
  });

  // ── Generic relay signal (for mesh or custom signaling) ─────────────────
  socket.on(SIGNAL, (data) => {
    const { to, signal } = data ?? {};
    if (!to || !signal) return;
    io.to(to).emit(SIGNAL, { from: socket.id, userId, signal });
  });

  // ── Media state toggle ──────────────────────────────────────────────────
  /**
   * Payload: { roomId, kind: 'audio'|'video', enabled: boolean }
   */
  socket.on(MEDIA_TOGGLE, (payload) => {
    const { roomId, kind, enabled } = payload ?? {};
    if (!roomId) return;
    socket.to(roomId).emit(MEDIA_STATE, { userId, kind, enabled });
  });

  // ── Disconnect ──────────────────────────────────────────────────────────
  socket.on("disconnect", (reason) => {
    console.log(`[RTC] ${userId} disconnected (${reason})`);

    // Clear any pending call timeout
    if (socket._callTimeout) {
      clearTimeout(socket._callTimeout);
      delete socket._callTimeout;
    }

    // Unregister from user→socket map
    roomService.unregister(userId, socket.id);

    // Notify call room participants if user was in a room
    const roomId = socket.currentRoom;
    if (roomId) {
      // Persist ended status caused by disconnect
      const disconnectCallInfo = callTracker.get(roomId);
      if (disconnectCallInfo?.callId) {
        const duration = callTracker.durationSeconds(roomId);
        void notifyCallEvent("end", { callId: disconnectCallInfo.callId, endedBy: userId, duration });
      }
      callTracker.clear(roomId);

      socket.to(roomId).emit(CALL_ENDED, { endedBy: userId });
      socket.to(roomId).emit(PEER_LEFT, { peerId: socket.id, userId });
    }
  });
};
