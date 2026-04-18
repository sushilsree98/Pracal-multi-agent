# Multi-agent video simulation service

Standalone **Node.js + Express** service that runs a **LangChain Deep Agents** orchestrator, simulates four audience personas on the same video (multimodal), merges through a **validator** subagent, **streams progress on PubNub**, and **POSTs the final JSON** to the CRUD server webhook.

LLM calls use **`@langchain/openai` `ChatOpenAI`** against an **OpenAI-compatible** HTTP API — the same pattern as the CRUD server (`LLM_BASE_URL` + `LLM_API_KEY`). The default base URL is Google’s **Gemini OpenAI adapter**; you can point `LLM_BASE_URL` elsewhere (OpenAI, Groq, etc.) if the deployment supports chat completions + your model.

## Troubleshooting: `401 Unauthorized` from `POST /simulate`

The CRUD server sends `X-Internal-Token: <MULTI_AGENT_INTERNAL_TOKEN>`. The multi-agent server compares it to `INTERNAL_TOKEN` or `MULTI_AGENT_INTERNAL_TOKEN` in **its** `.env`. If either side is unset or the strings differ (including accidental quotes or trailing spaces in `.env`), you get **401**. Restart both processes after editing `.env`.

## Troubleshooting: Google `aiplatform.googleapis.com` / “API keys are not supported”

That response comes from **Vertex AI**, not the Gemini OpenAI adapter. This service **does not** use bare `gemini*` model strings with LangChain’s Vertex provider. Ensure **`LLM_BASE_URL`** is the OpenAI-compatible Gemini endpoint (see `.env.example`) and **`LLM_API_KEY`** is your Google AI Studio key (or the key expected by whatever host `LLM_BASE_URL` points to).

## Prerequisites

- Node.js **20+** (Deep Agents / LangChain.js toolchain expects modern Node).
- **`LLM_API_KEY`** (and optionally **`LLM_BASE_URL`**) — same semantics as [`backend`](../backend/) `LLM_API_KEY` / `LLM_BASE_URL` (default: Gemini OpenAI adapter).
- **PubNub** publish + subscribe keys (publish is used by this service; subscribe key is returned to clients by the CRUD API).
- The **backend** (`social-intelligence-api`) configured with `MULTI_AGENT_*`, webhook secret, and Supabase migration `create_content_simulation_table.sql` applied.

## Setup

```bash
cd multi-agent
cp .env.example .env
# fill LLM_API_KEY, LLM_BASE_URL (optional), PUBNUB_*, INTERNAL_TOKEN, BACKEND_WEBHOOK_URL, WEBHOOK_SECRET
npm install
npm run dev
```

Default port: **4100** (`PORT`).

## Environment

| Variable | Purpose |
|----------|---------|
| `LLM_API_KEY` | API key for the OpenAI-compatible endpoint (Gemini adapter: Google AI Studio key). `GOOGLE_API_KEY` is accepted as a legacy alias. |
| `LLM_BASE_URL` | OpenAI-compatible base URL (default: Gemini `.../v1beta/openai/`). |
| `MODEL_ORCHESTRATOR` | Main orchestrator model id (default `gemini-3-flash-preview`) |
| `MODEL_PERSONA` | Persona tool model id (default `gemini-3.1-flash-lite-preview`) |
| `MODEL_VALIDATOR` | Validator subagent model id (default `gemini-3.1-flash-lite-preview`) |
| `PUBNUB_PUBLISH_KEY` / `PUBNUB_SUBSCRIBE_KEY` | PubNub keys for publishing stream envelopes |
| `INTERNAL_TOKEN` or `MULTI_AGENT_INTERNAL_TOKEN` | Shared secret; must **exactly** match backend `MULTI_AGENT_INTERNAL_TOKEN`. CRUD sends `X-Internal-Token`. |
| `BACKEND_WEBHOOK_URL` | e.g. `http://localhost:3000/api/v1/internal/simulate/webhook` |
| `WEBHOOK_SECRET` | Must match backend `SIMULATION_WEBHOOK_SECRET` |

## HTTP API

### `POST /simulate` (internal)

Headers:

- `X-Internal-Token: <INTERNAL_TOKEN>`
- `Content-Type: application/json`

Body:

```json
{
  "simulation_id": "<uuid>",
  "user_uid": "<uuid>",
  "channel": "sim.<user_uid>.<simulation_id>",
  "video_url": "https://.../video.mp4",
  "media_uid": "<optional uuid>",
  "caption": "<optional string>"
}
```

Returns **202** `{ "ok": true, "accepted": true, "simulation_id": "..." }` and runs the job asynchronously.

### `GET /healthz`

Returns `{ "ok": true }`.

## PubNub stream schema

Each message is an object including:

- `type`: `run.started` | `orchestrator.started` | `orchestrator.completed` | `persona.start` | `persona.complete` | `validator.fallback` | `final` | `error`
- `simulation_id`, `user_uid`, `channel`, `t` (timestamp ms)
- `persona` (when relevant): `scroller` | `value_seeker` | `emotional_viewer` | `sharer`
- `data`: payload (e.g. persona structured output, final simulation JSON, or `{ message }` on error)

## Architecture notes

- **Personas** are **LangChain tools** using **`ChatOpenAI`** + `withStructuredOutput` against `LLM_BASE_URL`, with the **full multimodal** user message (video as `data:video/mp4;base64,...`). Deep Agents’ built-in `task` subagent only forwards a **string** to subagents, so video is not passed through `task()`; tools keep four isolated vision runs.
- **Orchestrator / validator subagent** use **`ChatOpenAI`** instances passed into `createDeepAgent` (no bare `gemini*` strings), avoiding accidental **Vertex** routing.
- **Validator** is a **Deep Agents subagent** (`validator`) with structured output (`FinalSimulationSchema`). If extraction from the main transcript fails, **validator fallback** runs the same schema on the server.
- **Parallelism**: no shared in-memory state keyed by user; each job carries its own `simulation_id` and PubNub `channel` (`sim.{user_uid}.{simulation_id}`).

## CRUD server (backend) usage

1. Apply migration [`../backend/sql/create_content_simulation_table.sql`](../backend/sql/create_content_simulation_table.sql) in Supabase.
2. Set backend env vars (see `backend/.env.example`):
   - `MULTI_AGENT_URL`, `MULTI_AGENT_INTERNAL_TOKEN`, `SIMULATION_WEBHOOK_SECRET`
   - `PUBNUB_PUBLISH_KEY`, `PUBNUB_SUBSCRIBE_KEY`, optional `PUBNUB_SECRET_KEY` (for short-lived subscribe tokens)
3. Use the **same** `LLM_API_KEY` / `LLM_BASE_URL` pattern on **multi-agent** as on the backend if both call the same Gemini project.

Authenticated client calls:

`POST /api/v1/simulate/` with `Authorization: Bearer <supabase_access_token>` and JSON `{ "video_url": "..." }` or `{ "media_uid": "..." }`.

Response **202**:

```json
{
  "simulation_id": "...",
  "status": "pending",
  "channel": "sim.<user_uuid>.<simulation_id>",
  "pubnub": {
    "subscribeKey": "sub-c-...",
    "authToken": "optional-pam-token"
  }
}
```

4. Client subscribes to PubNub `channel` using `subscribeKey` and `authToken` (if present).
5. Client polls `GET /api/v1/simulate/:simulation_id` until `status` is `completed` (or `failed`), then reads JSONB columns (`conflict_engine`, `audience_reactions`, etc.).

### Webhook (multi-agent → backend)

`POST /api/v1/internal/simulate/webhook`

- Header: `X-Webhook-Secret: <SIMULATION_WEBHOOK_SECRET>`
- JSON body: `{ "simulation_id", "result", "status": { "ok": true|false, "error"?: "..." }, "media_uid"?: "..." }`

On success the backend updates `content_simulation` and sets `media.is_simulated = true` when `media_uid` is linked.

## Client snippet (browser)

```javascript
import PubNub from "pubnub";

const pn = new PubNub({
  subscribeKey: response.pubnub.subscribeKey,
  uuid: userId,
  ...(response.pubnub.authToken ? { authKey: response.pubnub.authToken } : {}),
});

pn.addListener({
  message: (evt) => {
    const m = evt.message;
    if (m.type === "final") {
      console.log("live final", m.data);
    }
  },
});

pn.subscribe({ channels: [response.channel] });
```

Use your bundler’s PubNub package; the shape of `evt.message` matches the server envelope described above.
