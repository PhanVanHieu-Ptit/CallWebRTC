# 3HChat — WebRTC Signaling Service

A lightweight, stateless WebRTC signaling microservice that routes SDP offers/answers and ICE candidates between peers. It owns no media — once signaling completes, the browser pair communicates directly P2P. Call state is tracked in Redis and persisted back to the main API so the broader platform has a consistent call history.

![Demo](./assets/demo.png)

---

## Tech Stack

| Technology | Why it was chosen |
|---|---|
| **Node.js (CommonJS)** | Minimal runtime overhead for a pure signaling relay; no transpilation needed |
| **Express 5** | Thin HTTP layer for health checks and internal notification endpoints |
| **Socket.IO 4** | Reliable WebSocket transport with automatic fallback and room-based event routing |
| **@socket.io/redis-adapter** | Distributes socket events across multiple instances — enables horizontal scaling |
| **Redis 5** | Pub/sub backbone for the Socket.IO adapter; also stores active call state |
| **JWT** | Validates every WebSocket handshake using the same secret as the main backend |

---

## Key Features

- **SDP signaling** — relays offer/answer between caller and callee without touching media
- **Trickle ICE** — forwards ICE candidates as they're discovered, minimizing connection setup time
- **Call lifecycle events** — `start-call → accept-call / reject-call → end-call`, with full state tracking
- **Media toggle relay** — forwards mute/camera-off state to the remote peer in real time
- **Room management** — generic `join-room / leave-room` for mesh call topologies
- **Call history notifier** — on call end/reject/miss, posts a `POST /internal/call-event` to the main API to persist the record
- **Redis adapter** — all Socket.IO events fan out across instances, making the service horizontally scalable
- **JWT authentication** — the Socket.IO handshake is rejected without a valid token, keeping signaling private
- **Debug endpoint** — `GET /debug/connections` lists connected users (development only)

---

## Architecture

```
Browser A ──┐                       ┌── Browser B
            │  Socket.IO (WSS)      │
            └─► Signaling Server ◄──┘
                  │        │
                  │      Redis (pub/sub, call state)
                  │
                  └─► POST /internal/call-event
                        │
                      Main API (Telegram-mini)
                        │
                      MongoDB (call record)
```

Peers connect **directly** (P2P) once signaling is complete. The server only relays SDP and ICE — media never passes through it.

---

## Socket Events

| Event (client → server) | Broadcast to | Description |
|---|---|---|
| `join-room` | room | Join a named room for mesh calls |
| `leave-room` | room | Leave a room |
| `start-call` | callee user room | Send SDP offer to start a call |
| `accept-call` | caller user room | Send SDP answer to accept |
| `reject-call` | caller user room | Decline incoming call |
| `end-call` | peer | End an active call |
| `ice-candidate` | peer | Forward an ICE candidate |
| `media-toggle` | peer | Relay mute/camera state change |

---

## Installation & Setup

### Prerequisites

- Node.js 20+
- Redis instance (local or remote)
- Running `Telegram-mini` backend (for call persistence)
- Shared `JWT_SECRET` and `INTERNAL_API_KEY` with the main backend

### Steps

```bash
# 1. Enter the directory
cd CallWebRTC

# 2. Install dependencies
npm install

# 3. Configure environment
cp .env.example .env
```

### Key environment variables

```env
PORT=4000

JWT_SECRET=your_jwt_secret          # must match Telegram-mini
INTERNAL_API_KEY=shared_secret      # used when calling back to main API

REDIS_URL=redis://localhost:6379

BACKEND_API_URL=http://localhost:3000
CORS_ORIGIN=http://localhost:5173
```

```bash
# 4. Start in development mode
npm run dev
# Service starts on http://localhost:4000

# Health check
curl http://localhost:4000/health
```

---

## What I Learned

1. **Designing a stateless signaling server** means treating Redis as the source of truth for which users are connected and which calls are active. Any instance can handle any event because the shared state lives in Redis — not in process memory. This made zero-downtime deployments possible.

2. **WebRTC media is genuinely peer-to-peer** — the signaling server only needs to exist long enough for the SDP handshake and ICE trickle. Understanding this early meant the service stayed small and focused: it never needed to proxy audio/video, only tiny JSON blobs.

3. **Authenticating Socket.IO at the handshake level** (not per-event) is the right pattern. JWT validation in the `connection` middleware means every subsequent event in that session is pre-authorized — no repeated token checks, no risk of unauthenticated events slipping through mid-session.

4. **The call history notifier pattern** — posting back to the main API on call state changes rather than having the main API poll this service — keeps the architecture event-driven and avoids coupling the two services at the database level. The main API stays authoritative over its own data.

5. **Redis pub/sub for Socket.IO scaling** is nearly transparent to implement (`@socket.io/redis-adapter` wraps it), but the architectural insight it unlocks is significant: any number of instances can run behind a load balancer, and a message emitted on instance A automatically reaches a client connected to instance B.
