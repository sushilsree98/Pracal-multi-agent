# Multi-Agent Video Simulation Service

Standalone **Node.js + Express** service that runs a **multi-agent simulation pipeline** on short-form video content. It describes the video once via a multimodal LLM, runs four audience personas in parallel, deterministically synthesizes a final simulation report, **streams real-time progress over PubNub**, and **POSTs the result** to the backend webhook.

LLM calls use **`@langchain/openai` `ChatOpenAI`** against an **OpenAI-compatible** HTTP API — the same pattern as the backend (`LLM_BASE_URL` + `LLM_API_KEY`). The default base URL is Google's **Gemini OpenAI adapter**; you can point `LLM_BASE_URL` elsewhere (OpenAI, Groq, etc.) if the deployment supports chat completions + your model.

---

## Architecture

### Pipeline flow

```
Video URL
   │
   ▼
┌──────────────────┐
│  Download + Norm  │   Download video, normalize for vision model
└────────┬─────────┘
         ▼
┌──────────────────┐
│  Describe Video   │   Multimodal LLM call (MODEL_DESCRIBER) — exactly once
│  (vision model)   │   Produces a detailed textual description
└────────┬─────────┘
         ▼
┌──────────────────────────────────────────────────┐
│            Run 4 Personas in Parallel             │
│  ┌──────────┐ ┌──────────────┐ ┌──────────────┐  │
│  │ Scroller │ │ Value Seeker │ │  Emotional   │  │
│  │          │ │              │ │   Viewer     │  │
│  └──────────┘ └──────────────┘ └──────────────┘  │
│                 ┌──────────┐                      │
│                 │  Sharer  │                      │
│                 └──────────┘                      │
│  Each uses MODEL_PERSONA with text description    │
└────────┬─────────────────────────────────────────┘
         ▼
┌──────────────────┐
│    Synthesize     │   Deterministic merge — no LLM call
│  Final Report     │   Conflict engine, consensus, win/loss map
└────────┬─────────┘
         ▼
   PubNub "final" event  +  Webhook POST to backend
```

### Job queue + concurrency control

The service uses an **in-process FIFO job queue** with bounded concurrency to prevent LLM rate-limit exhaustion and resource contention:

- **`MAX_SIMULATION_CONCURRENCY`** (default: `2`) — max simulations running simultaneously
- **`MAX_SIMULATION_QUEUE_SIZE`** (default: `20`) — max jobs waiting before returning `429`
- Jobs are processed in FIFO order; when a running job completes, the next queued job starts
- All waiting jobs receive **real-time `queue.position` PubNub events** whenever positions shift
- Returns `429 Too Many Requests` when the queue is full

```
Request 1 ──→ [RUNNING]    position: 0
Request 2 ──→ [RUNNING]    position: 0
Request 3 ──→ [WAITING]    position: 1  ← PubNub: queue.position {position: 1}
Request 4 ──→ [WAITING]    position: 2  ← PubNub: queue.position {position: 2}
                 │
     Request 1 finishes...
                 │
Request 3 ──→ [RUNNING]    position: 0  ← PubNub: queue.position {position: 0}
Request 4 ──→ [WAITING]    position: 1  ← PubNub: queue.position {position: 1}
```

### Key design notes

- **No orchestrator/ReAct loop** — the pipeline is linear and deterministic. The multimodal model is called exactly once per simulation (describe step), then four lightweight persona models run in parallel on the text description.
- **Synthesize is pure computation** — no LLM call, no I/O. Merges persona outputs into conflict engine, consensus scores, cognitive load, and win/loss map via `FinalSimulationSchema` (Zod).
- **Each pipeline call makes ~6 LLM requests**: 1 describe (multimodal) + 4 personas (text-only) + 0 synthesis. At concurrency 2, peak is ~12 concurrent LLM calls.
- **No shared in-memory state** keyed by user; each job carries its own `simulation_id` and PubNub `channel`.

> **Scaling note:** The in-process queue works for single-instance deployments. For horizontal scaling, swap the queue for Redis/RabbitMQ — the queue interface (`enqueue`, `getPosition`, `getStats`, `onPositionChange`) is designed for this.

---

## Troubleshooting

### `401 Unauthorized` from `POST /simulate`

The backend sends `X-Internal-Token: <MULTI_AGENT_INTERNAL_TOKEN>`. The multi-agent server compares it to `INTERNAL_TOKEN` or `MULTI_AGENT_INTERNAL_TOKEN` in **its** `.env`. If either side is unset or the strings differ (including accidental quotes or trailing spaces in `.env`), you get **401**. Restart both processes after editing `.env`.

### Google `aiplatform.googleapis.com` / "API keys are not supported"

That response comes from **Vertex AI**, not the Gemini OpenAI adapter. This service **does not** use bare `gemini*` model strings with LangChain's Vertex provider. Ensure **`LLM_BASE_URL`** is the OpenAI-compatible Gemini endpoint (see `.env.example`) and **`LLM_API_KEY`** is your Google AI Studio key (or the key expected by whatever host `LLM_BASE_URL` points to).

---

## Prerequisites

- Node.js **20+** (LangChain.js toolchain expects modern Node).
- **`LLM_API_KEY`** (and optionally **`LLM_BASE_URL`**) — same semantics as [`backend`](../backend/) `LLM_API_KEY` / `LLM_BASE_URL` (default: Gemini OpenAI adapter).
- **PubNub** publish + subscribe keys (publish is used by this service; subscribe key is returned to clients by the backend API).
- The **backend** (`social-intelligence-api`) configured with `MULTI_AGENT_*`, webhook secret, and Supabase migration applied.

---

## Setup

```bash
cd multi-agent
cp .env.example .env
# fill LLM_API_KEY, PUBNUB_*, INTERNAL_TOKEN, BACKEND_WEBHOOK_URL, WEBHOOK_SECRET
npm install
npm run dev
```

Default port: **4100** (`PORT`).

---

## Environment

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4100` | HTTP listen port |
| `NODE_ENV` | `development` | Node environment |
| `LLM_API_KEY` | — | API key for the OpenAI-compatible endpoint. `GOOGLE_API_KEY` accepted as legacy alias |
| `LLM_BASE_URL` | Gemini `.../v1beta/openai/` | OpenAI-compatible base URL |
| `MODEL_ORCHESTRATOR` | `gemini-3-flash-preview` | Main orchestrator model id |
| `MODEL_PERSONA` | `gemini-3.1-flash-lite-preview` | Persona tool model id |
| `MODEL_DESCRIBER` | Same as `MODEL_ORCHESTRATOR` | Multimodal describer model id (must support video) |
| `PUBNUB_PUBLISH_KEY` | — | PubNub publish key |
| `PUBNUB_SUBSCRIBE_KEY` | — | PubNub subscribe key |
| `INTERNAL_TOKEN` | — | Shared secret; must **exactly** match backend `MULTI_AGENT_INTERNAL_TOKEN`. Also accepts `MULTI_AGENT_INTERNAL_TOKEN` as alias |
| `BACKEND_WEBHOOK_URL` | — | e.g. `http://localhost:3000/api/v1/internal/simulate/webhook` |
| `WEBHOOK_SECRET` | — | Must match backend `SIMULATION_WEBHOOK_SECRET` |
| `MAX_SIMULATION_CONCURRENCY` | `2` | Max simulations running in parallel |
| `MAX_SIMULATION_QUEUE_SIZE` | `20` | Max jobs waiting in queue (exceeding returns 429) |
| `AGENT_TRACE` | `off` | Tracing level: `off`, `summary`, `full` |

---

## HTTP API

### `POST /simulate` (internal)

Called by the backend, not directly by clients.

Headers:
- `X-Internal-Token: <INTERNAL_TOKEN>`
- `Content-Type: application/json`

Body:

```json
{
  "simulation_id": "<uuid>",
  "user_uid": "<uuid>",
  "channel": "sim.<user_uid>",
  "video_url": "https://.../video.mp4",
  "media_uid": "<optional uuid>",
  "caption": "<optional string>"
}
```

Response **202**:

```json
{
  "ok": true,
  "accepted": true,
  "simulation_id": "...",
  "queue_position": 0,
  "queue_depth": 3
}
```

- `queue_position: 0` = started immediately, `1+` = waiting in queue
- `queue_depth` = total jobs (running + waiting)

Response **429** (queue full):

```json
{ "error": "Simulation queue is full. Please try again later." }
```

### `GET /simulate/:id/status` (internal)

Returns the current queue position for a simulation.

Headers:
- `X-Internal-Token: <INTERNAL_TOKEN>`

Response **200**:

```json
{
  "simulation_id": "...",
  "queue_position": 2,
  "queue_running": 2,
  "queue_waiting": 3,
  "queue_total": 5
}
```

### `GET /healthz`

Returns `{ "ok": true }`.

---

## PubNub stream schema

Each message is an object published to the simulation's PubNub channel, including:

- `type` — event type (see below)
- `simulation_id`, `user_uid`, `channel`, `t` (timestamp ms)
- `persona` (when relevant): `scroller` | `value_seeker` | `emotional_viewer` | `sharer`
- `data` — payload specific to the event type

### Event types

| Type | Stage | Description |
|---|---|---|
| `queue.position` | Queue | `{ position: N }` — updated queue position (1+ = waiting, 0 = about to start) |
| `run.started` | Pipeline | `{ video_url }` — job has started, video download beginning |
| `pipeline.started` | Pipeline | LLM pipeline beginning (after download + normalization) |
| `describe.start` | Describe | Multimodal describe step started |
| `describe.complete` | Describe | `{ chars }` — description text produced |
| `persona.start` | Personas | `{ simulation_id }` — specific persona analysis starting |
| `persona.complete` | Personas | Persona structured output (full JSON) |
| `pipeline.completed` | Pipeline | All LLM steps complete |
| `final` | Result | Full simulation result JSON |
| `error` | Error | `{ message }` — pipeline error |

---

## Backend integration

### Setup

1. Apply the `content_simulation` migration in Supabase.
2. Set backend env vars (see `backend/.env.example`):
   - `MULTI_AGENT_URL`, `MULTI_AGENT_INTERNAL_TOKEN`, `SIMULATION_WEBHOOK_SECRET`
   - `PUBNUB_PUBLISH_KEY`, `PUBNUB_SUBSCRIBE_KEY`, optional `PUBNUB_SECRET_KEY` (for short-lived subscribe tokens)
3. Use the **same** `LLM_API_KEY` / `LLM_BASE_URL` pattern on **multi-agent** as on the backend if both call the same Gemini project.

### Client flow

1. Client calls `POST /api/v1/simulate/` with `Authorization: Bearer <supabase_access_token>` and `{ "media_uid": "..." }`.

2. Backend responds **202**:

```json
{
  "simulation_id": "...",
  "status": "pending",
  "channel": "sim.<user_uuid>",
  "queue_position": 1,
  "queue_depth": 3,
  "pubnub": {
    "subscribeKey": "sub-c-...",
    "authToken": "optional-pam-token"
  }
}
```

3. Client subscribes to PubNub `channel`. If `queue_position > 0`, shows "Queued (#N)" status with live position updates via `queue.position` events.

4. When `run.started` arrives, the queue wait is over — pipeline is running. Client shows streaming progress.

5. On `final`, client receives the complete simulation result in real-time. Client can also poll `GET /api/v1/simulate/:simulation_id` for the persisted row.

### Webhook (multi-agent → backend)

`POST /api/v1/internal/simulate/webhook`

- Header: `X-Webhook-Secret: <SIMULATION_WEBHOOK_SECRET>`
- JSON body: `{ "simulation_id", "result", "status": { "ok": true|false, "error"?: "..." }, "media_uid"?: "..." }`

On success the backend updates `content_simulation` and sets `media.is_simulated = true` when `media_uid` is linked.

---

## Project structure

```
multi-agent/
├── src/
│   ├── agents/                    # LLM pipeline steps
│   │   ├── runSimulation.js       # Main pipeline orchestrator
│   │   ├── describeVideoTool.js   # Multimodal video → text description
│   │   ├── personaTools.js        # 4 persona agents (parallel)
│   │   ├── synthesizeFinalSimulation.js  # Deterministic merge (no LLM)
│   │   ├── prompts.js             # System prompts for all agents
│   │   ├── schemas.js             # Zod schemas for structured output
│   │   ├── openaiCompatLlm.js     # ChatOpenAI factory
│   │   ├── parseModelJson.js      # Safe JSON parsing from LLM output
│   │   └── personaOutputCoerce.js # Coerce/validate persona output
│   ├── config/
│   │   └── env.js                 # Environment variable parsing
│   ├── controllers/
│   │   └── simulate.controller.js # HTTP handlers (POST /simulate, GET status)
│   ├── queue/
│   │   └── jobQueue.js            # In-process FIFO queue with concurrency
│   ├── routes/
│   │   └── simulate.routes.js     # Express router
│   ├── services/
│   │   ├── pubnubPublisher.js     # PubNub event publishing
│   │   ├── webhookClient.js       # Backend webhook POST
│   │   ├── videoLoader.js         # Video download + content blocks
│   │   └── videoNormalize.js      # Video byte normalization for LLM
│   ├── utils/
│   │   ├── logger.js              # Structured logging
│   │   └── serializeError.js      # Error chain extraction
│   ├── app.js                     # Express app
│   └── server.js                  # HTTP server entry point
├── .env.example
├── package.json
└── README.md
```

---

## Client snippet (browser)

```javascript
import PubNub from "pubnub";

const pn = new PubNub({
  subscribeKey: response.pubnub.subscribeKey,
  userId: userId,
  ...(response.pubnub.authToken ? { authKey: response.pubnub.authToken } : {}),
});

pn.addListener({
  message: (evt) => {
    const m = evt.message;

    if (m.type === "queue.position") {
      console.log(`Queue position: #${m.data.position}`);
      return;
    }

    if (m.type === "run.started") {
      console.log("Simulation is now running...");
    }

    if (m.type === "final") {
      console.log("Simulation complete:", m.data);
    }

    if (m.type === "error") {
      console.error("Simulation failed:", m.data.message);
    }
  },
});

pn.subscribe({ channels: [response.channel] });
```
