# PolyLLM Gateway

<div align="center">

![Build Status](https://github.com/Shubhamraj8/PolyLLM/workflows/Test%20%26%20Lint/badge.svg)
![Python](https://img.shields.io/badge/Python-3.12-blue?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-0.141-009688?logo=fastapi&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-7.4-DC382D?logo=redis&logoColor=white)
[![Deploy to Render](https://img.shields.io/badge/Live%20on-Render-46E3B7?logo=render&logoColor=white)](https://polyllm.onrender.com)
![License](https://img.shields.io/badge/License-MIT-green)

**A production-grade, OpenAI-compatible LLM gateway with multi-provider fallback routing, distributed circuit breakers, rate limiting, cost tracking, and full observability.**

🌐 **Live Demo:** [https://polyllm.onrender.com](https://polyllm.onrender.com)

</div>

---

## 📖 Overview

PolyLLM Gateway is a self-hosted service that sits between your application and LLM providers (Groq and Gemini). It exposes an OpenAI-compatible REST API, so an existing OpenAI client only needs a new base URL and an `X-API-Key` header.

If a provider is down, rate-limited, or slow, the gateway retries it, then moves to the next provider in the configured chain. The calling application sees one normal response.

**Contents:** [Architecture](#-architecture) · [Backend system design](#-backend-system-design) · [Admin dashboard](#-admin-dashboard) · [Getting started](#-getting-started) · [API reference](#-api-reference) · [Configuration](#%EF%B8%8F-configuration-reference) · [Project structure](#-project-structure)

---

## 🧭 Architecture

```mermaid
flowchart TB
    client["Your app<br/>OpenAI SDK, curl"]
    browser["Admin dashboard<br/>React, in the browser"]

    subgraph gateway["PolyLLM Gateway (FastAPI, one container)"]
        direction TB
        mw["Middleware<br/>size limit, request ID, logging, CORS"]
        auth["API key check"]
        rl["Rate limiter"]
        router["Router<br/>fallback chain, model mapping"]
        cb["Circuit breakers<br/>one per provider"]
        adapters["Provider adapters<br/>retries, timeouts, format conversion"]
        post["Cost tracker and audit logger"]
        admin["Admin routes<br/>stats, config reload"]
    end

    redis[("Redis")]
    config["config.yaml"]
    groq["Groq API"]
    gemini["Gemini API"]
    prom["Prometheus"] --> grafana["Grafana"]

    client -->|"POST /v1/chat/completions"| mw
    browser -->|"/admin/*"| mw
    mw --> auth
    auth --> rl --> router
    auth --> admin
    router --> cb --> adapters
    adapters -->|"tried first"| groq
    adapters -->|"fallback"| gemini
    router --> post

    rl <--> redis
    cb <--> redis
    post --> redis
    admin --> redis
    config --> router
    config --> admin
    gateway -.->|"metrics"| prom
```

| Component | Code | Responsibility |
|---|---|---|
| **Middleware** | `app/api/middleware/` | Rejects bodies over 10 MB, assigns an `X-Request-ID`, writes one structured log line per request |
| **Dependencies** | `app/dependencies.py` | Checks the API key and hands shared components to the routes |
| **Rate limiter** | `app/rate_limit/limiter.py` | Limits requests per API key, then per client IP |
| **Router** | `app/routing/router.py` | Walks the fallback chain, maps model names, skips providers whose breaker is open |
| **Circuit breaker** | `app/resilience/circuit_breaker.py` | Tracks failures per provider and stops sending traffic to one that keeps failing |
| **Provider adapters** | `app/providers/` | Convert between the OpenAI format and each provider's API, with retries and timeouts |
| **Cost tracker** | `app/cost/tracker.py` | Adds up tokens and estimated USD by provider, model and day |
| **Audit logger** | `app/audit/logger.py` | Keeps a capped list of recent requests |
| **Metrics** | `app/monitoring/metrics.py` | Defines the Prometheus counters, histogram and gauge |

All components are created once at startup, in the `lifespan` function of `app/main.py`, and stored on `app.state`.

---

## 🧩 Backend System Design

### Request lifecycle

```mermaid
sequenceDiagram
    autonumber
    participant C as Client
    participant G as Gateway
    participant R as Redis
    participant P1 as Groq
    participant P2 as Gemini

    C->>G: POST /v1/chat/completions
    G->>G: Size limit, request ID, API key, body validation
    G->>R: Count request against key and IP limits
    alt Over a limit
        G-->>C: 429 rate_limit_exceeded
    end
    G->>R: Is Groq's breaker open?
    G->>P1: Send request (up to 3 attempts)
    P1--xG: 503 or timeout
    G->>R: Record Groq failure
    G->>R: Is Gemini's breaker open?
    G->>P2: Send request with the model mapped to Gemini
    P2-->>G: 200
    G->>R: Record success, cost, tokens and audit entry
    G-->>C: 200 with x_gateway metadata
```

If every provider fails or is skipped, the client gets a `503` and the failure is written to the audit log.

### Routing and fallback

- **The chain picks the provider, not the model name.** The router tries providers in the order given by `routing.default_chain`. To use another chain, change `default_chain` and reload.
- **Models are mapped per provider.** A model the provider supports is used as is, a known alias is mapped, and anything else uses that provider's `default_model`. See [Model aliases](#model-aliases).
- **Open breakers are skipped** without a network call, and don't appear in `providers_tried`.
- **Any provider error moves to the next provider**, including a `401` from a bad provider key.

### Circuit breaker

Each provider has its own breaker. Its state is stored in Redis, so every gateway instance sees the same thing.

```mermaid
stateDiagram-v2
    [*] --> CLOSED
    CLOSED --> OPEN: 5 failures within 60 s
    OPEN --> HALF_OPEN: 30 s cooldown has passed
    HALF_OPEN --> CLOSED: a request succeeds
    HALF_OPEN --> OPEN: a request fails
```

- One failure means one request that failed after all its retries.
- The move from `OPEN` to `HALF_OPEN` has no timer. It happens the next time something reads the state after the cooldown.
- `HALF_OPEN` doesn't limit concurrency: requests arriving at the same moment all go through, and the first result decides the next state.

### Retries and timeouts

| Provider result | Retried? | Then |
|---|---|---|
| `429`, `500`, `502`, `503`, `504`, timeout, connection error | Yes, up to 3 attempts | Next provider |
| `400`, `401`, `403`, `404` | No | Next provider |

Retries wait with exponential backoff (0.1 s, doubling, 5 s at most) plus random jitter. Read timeouts are 10 s for Groq and 15 s for Gemini, with a 5 s connect timeout for both.

### Rate limiting

Two fixed-window counters run on Redis `INCR` and `EXPIRE`: one per API key (100 requests per 60 s) and one per client IP (50 per 60 s). The key limit is checked first. The client IP comes from `CF-Connecting-IP`, then `X-Forwarded-For`, then the socket address.

A fixed window is cheap, at one or two Redis commands per check. The cost is that a client can send up to twice the limit across a window boundary.

### Streaming

With `"stream": true`, the router falls back only until a provider starts responding. Once chunks are flowing, a failure ends the stream instead of switching provider. Gemini's events are converted to OpenAI chunks, and the gateway adds a final chunk with the `x_gateway` metadata.

Streamed requests differ in two ways:
- Token counts are estimates (words in the prompt, chunks in the reply), so cost is approximate.
- Successful streams count towards cost and metrics but aren't written to the audit log, so the dashboard's request list doesn't show them.

### Redis data model

| Key | Type | Expires | Purpose |
|---|---|---|---|
| `cb:{provider}:state` | string | Never | `CLOSED`, `OPEN` or `HALF_OPEN` |
| `cb:{provider}:failures` | counter | 60 s window | Failures in the current window |
| `cb:{provider}:opened_at` | string | Never | Unix time the breaker last opened |
| `rl:key:{api_key}` | counter | 60 s window | Requests per API key |
| `rl:ip:{ip}` | counter | 60 s window | Requests per client IP |
| `audit:requests` | list | Capped at 10,000 entries | Newest request first |
| `cost:total` | float | Never | Estimated spend in USD |
| `cost:by_provider:{provider}` | float | Never | Spend per provider |
| `cost:by_model:{model}` | float | Never | Spend per model |
| `cost:daily:{YYYY-MM-DD}` | float | 30 days | Spend per UTC day |
| `cost:tokens:total` | counter | Never | Tokens used |

### Scaling and failure behaviour

- **The gateway is stateless.** Everything shared lives in Redis, so you can run several instances behind a load balancer. `POST /admin/reload` only affects the instance that receives it.
- **Redis is required.** The gateway won't start without it, and requests return `500` if it becomes unreachable.

### Error responses

Gateway errors share one shape:

```json
{"error": {"code": "all_providers_failed", "message": "All providers failed in the routing chain.", "type": "service_unavailable", "providers_tried": ["groq", "gemini"]}}
```

| Status | Code | When |
|---|---|---|
| `401` | FastAPI `detail` body | Missing or wrong `X-API-Key` |
| `413` | `payload_too_large` | Body over 10 MB |
| `422` | FastAPI `detail` body | Request fails validation |
| `429` | `rate_limit_exceeded` | Key or IP limit reached; includes `retry_after` in seconds |
| `503` | `all_providers_failed` | Every provider failed or was skipped |

---

## 📟 Admin Dashboard

The React app in `dashboard/` is built into the Docker image and served by the gateway at `/`. It polls `GET /admin/stats` every 5 seconds.

- **Routing diagram:** each provider in fallback order, with its breaker drawn open, half open or closed.
- **Response times:** one bar per recent request, coloured by the provider that answered.
- **Recent requests:** the last 50 audit entries, with filters, sorting, search and CSV export.
- **Configuration:** the loaded `config.yaml`, with a reload button.
- **Demo mode:** sample data and simulated breaker trips that never reach the gateway.

To work on it, run the gateway on port 8000, then:

```bash
cd dashboard
npm install
npm run dev     # http://localhost:3001
npm test        # routing headline logic
```

---

## ✨ Feature Highlights

| Feature | Detail |
|---|---|
| **OpenAI-Compatible API** | Works with the `openai` Python SDK: set `base_url` and send the `X-API-Key` header. |
| **Automatic Fallback Routing** | Configurable chains (e.g. Groq → Gemini). If Groq fails, requests seamlessly move to Gemini. |
| **Distributed Circuit Breaker** | Three-state machine (CLOSED → OPEN → HALF\_OPEN) backed by Redis. Multiple gateway instances share the same CB state. |
| **Retry with Exponential Backoff** | Tenacity-powered retry logic with jitter. Only retries transient errors (429, 5xx, timeouts). 400/401 move straight to the next provider. |
| **Dual-Layer Rate Limiting** | Fixed-window rate limiter enforced separately per API key AND per client IP. Proxy-aware — reads `X-Forwarded-For` / `CF-Connecting-IP`. |
| **Cost & Token Tracking** | Tracks prompt + completion tokens and estimated USD cost per request by provider and model, with daily breakdowns in Redis. |
| **Secure Audit Logging** | Circular audit log stored in Redis. API keys cut to their first 8 characters. Client IPs anonymised with SHA-256 before storage. |
| **Config Hot-Reload** | `POST /admin/reload` re-reads `config.yaml` at runtime under an asyncio lock. Change fallback chains and default models without a restart. |
| **Request Size Enforcement** | Payloads over 10 MB are rejected at the middleware layer with HTTP `413` before any routing logic runs. |
| **Prometheus + Grafana** | Pre-provisioned Grafana dashboard exposing latency histograms, request counts, token usage, and per-provider circuit breaker states. |
| **91% Test Coverage** | 70 tests across unit, integration, and end-to-end layers using fakeredis and respx — no real network calls in tests. |

---

## 🧱 Tech Stack

| Layer | Technology |
|---|---|
| **Runtime** | Python 3.12, FastAPI, Uvicorn (ASGI) |
| **State & Storage** | Redis 7.4 (circuit breaker, rate limiter, audit, cost tracking) |
| **Resilience** | Tenacity (retry + backoff), asyncio.Lock (hot-reload safety) |
| **HTTP Client** | HTTPX AsyncClient (provider calls) |
| **Validation** | Pydantic v2 (request schemas, config models) |
| **Configuration** | YAML (config.yaml) + pydantic-settings (.env) |
| **Observability** | Prometheus Client, Grafana 11.2 |
| **Dashboard** | React 19, TypeScript, Vite, Tailwind CSS 4, Recharts |
| **Testing** | Pytest, pytest-asyncio, Fakeredis, RESPX |
| **Code Quality** | Ruff, Black, pre-commit |
| **Containerisation** | Docker, Docker Compose |
| **CI/CD** | GitHub Actions (test + lint + audit on every push) |

---

## 🚀 Getting Started

### Prerequisites

- Python 3.12+
- Docker & Docker Compose
- A [Groq API key](https://console.groq.com/) and a [Gemini API key](https://aistudio.google.com/). Both variables must be set for the gateway to start.

### 1. Clone & Configure

```bash
git clone https://github.com/Shubhamraj8/PolyLLM.git
cd PolyLLM
cp .env.example .env
```

Edit `.env` and fill in your credentials:

```env
GROQ_API_KEY=gsk_xxxxxxxxxxxxxxxxxxxx
GEMINI_API_KEY=AIzaxxxxxxxxxxxxxxxxxxxxxxxxx
GATEWAY_API_KEY=your-secret-gateway-key   # clients send this in X-API-Key header
```

### 2. Start Supporting Services

Starts Redis, Prometheus, and Grafana in the background:

```bash
docker-compose up -d
```

| Service | URL |
|---|---|
| Redis | `localhost:6379` |
| Prometheus | http://localhost:9090 |
| Grafana | http://localhost:3000 (admin / admin) |

### 3. Run the Gateway (Development)

```bash
python -m venv venv
source venv/bin/activate    # Windows: .\venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

The gateway is now live at **http://localhost:8000**.

---

## 🐳 Full Stack Docker Deployment

Spin up all four services (gateway + Redis + Prometheus + Grafana) together:

```bash
docker-compose -f docker-compose.full.yml up --build -d
```

| Service | URL |
|---|---|
| **Gateway API** | http://localhost:8000 |
| **Admin Dashboard** | http://localhost:8000/ |
| **Prometheus** | http://localhost:9090 |
| **Grafana** | http://localhost:3000 |

---

## 🌐 Live Demo

PolyLLM is deployed on Render and fully operational. Try it right now — no setup needed:

**Admin Dashboard:**
```
https://polyllm.onrender.com/
```

**Health check:**
```bash
curl https://polyllm.onrender.com/health
```

**Chat completion (bring your own `GATEWAY_API_KEY`):**
```bash
curl -X POST https://polyllm.onrender.com/v1/chat/completions \
  -H "Content-Type: application/json" \
  -H "X-API-Key: $GATEWAY_API_KEY" \
  -d '{
    "model": "gpt-4",
    "messages": [{"role": "user", "content": "Explain circuit breakers in one sentence."}]
  }'
```

**Streaming:**
```bash
curl -X POST https://polyllm.onrender.com/v1/chat/completions \
  -H "Content-Type: application/json" \
  -H "X-API-Key: $GATEWAY_API_KEY" \
  -d '{"model": "gpt-4", "messages": [{"role": "user", "content": "Hello!"}], "stream": true}'
```

> **Note:** The free Render tier spins down after 15 minutes of inactivity. The first request may take ~30 seconds to cold-start.

---

## 🔌 API Reference

The `/v1` routes follow the OpenAI format. `/v1/chat/completions` and `/admin/*` require the `X-API-Key` header.

A pre-configured **Postman Collection** is available in [`docs/PolyLLM.postman_collection.json`](docs/PolyLLM.postman_collection.json) (see [docs/README.md](docs/README.md) for import instructions).


### POST `/v1/chat/completions`

Send a chat completion request. Supports model aliases that map to upstream providers.

**OpenAI SDK:**
```python
from openai import OpenAI

client = OpenAI(
    base_url="http://localhost:8000/v1",
    api_key="your-secret-gateway-key",
    default_headers={"X-API-Key": "your-secret-gateway-key"},
)
```

**Request:**
```bash
curl -X POST http://localhost:8000/v1/chat/completions \
  -H "Content-Type: application/json" \
  -H "X-API-Key: your-secret-gateway-key" \
  -d '{
    "model": "gpt-4",
    "messages": [
      {"role": "system", "content": "You are a concise assistant."},
      {"role": "user",   "content": "What is a circuit breaker pattern?"}
    ],
    "temperature": 0.7,
    "max_tokens": 256
  }'
```

**Streaming Request (`"stream": true`):**
```bash
curl -X POST http://localhost:8000/v1/chat/completions \
  -H "Content-Type: application/json" \
  -H "X-API-Key: your-secret-gateway-key" \
  -d '{
    "model": "gpt-4",
    "messages": [{"role": "user", "content": "Tell me a joke."}],
    "stream": true
  }'
```

**Streaming Response (`Content-Type: text/event-stream`):**
```http
data: {"id":"chatcmpl-123","object":"chat.completion.chunk","created":1728000000,"model":"mixtral-8x7b-32768","choices":[{"index":0,"delta":{"role":"assistant","content":"Why"},"finish_reason":null}]}

data: {"id":"chatcmpl-123","object":"chat.completion.chunk","created":1728000000,"model":"mixtral-8x7b-32768","choices":[{"index":0,"delta":{"content":" did..."},"finish_reason":"stop"}]}

data: {"id":"chatcmpl-req-7f3a2b","object":"chat.completion.chunk","created":1728000000,"model":"gpt-4","choices":[],"x_gateway":{"provider_used":"groq","model_used":"mixtral-8x7b-32768","latency_ms":210,"request_id":"req-7f3a2b","fallback_triggered":false,"providers_tried":["groq"],"estimated_cost_usd":0.0}}

data: [DONE]
```

**Response (200 OK - Non-Streaming):**
```json
{
  "id": "chatcmpl-abc123",
  "object": "chat.completion",
  "created": 1728000000,
  "model": "mixtral-8x7b-32768",
  "choices": [{
    "index": 0,
    "message": {"role": "assistant", "content": "A circuit breaker ..."},
    "finish_reason": "stop"
  }],
  "usage": {
    "prompt_tokens": 28,
    "completion_tokens": 52,
    "total_tokens": 80
  },
  "x_gateway": {
    "provider_used": "groq",
    "model_used": "mixtral-8x7b-32768",
    "latency_ms": 312,
    "request_id": "req-7f3a2b",
    "fallback_triggered": false,
    "providers_tried": ["groq"],
    "estimated_cost_usd": 0.0
  }
}
```


### Model Aliases

| Requested model | On Groq | On Gemini |
|---|---|---|
| `gpt-4` | `mixtral-8x7b-32768` | `gemini-1.5-flash` |
| `gpt-3.5-turbo` | `llama-3.1-8b-instant` | `gemini-1.5-flash-8b` |
| Any other name | Used as is if Groq supports it, otherwise `default_model` | Used as is if Gemini supports it, otherwise `default_model` |

With the default chain, asking for `gemini-1.5-flash` still tries Groq first, using Groq's default model.

### GET `/v1/models`

Returns the list of all supported models.

```bash
curl http://localhost:8000/v1/models
```

### GET `/health`

Returns gateway health including Redis connectivity, circuit breaker states, and uptime.

```bash
curl http://localhost:8000/health
```

```json
{
  "status": "healthy",
  "timestamp": "2026-08-20T18:00:00.000000+00:00",
  "version": "0.1.0",
  "uptime_seconds": 3600,
  "redis": {"status": "connected", "latency_ms": 1},
  "providers": {
    "groq":   {"circuit_breaker": "CLOSED", "failure_count": 0},
    "gemini": {"circuit_breaker": "CLOSED", "failure_count": 0}
  },
  "config": {"fallback_order": ["groq", "gemini"]}
}
```

### GET `/admin/stats` *(Auth required)*

Everything the dashboard shows. `overview` covers the last 50 audit entries, except `total_cost_usd` and `total_tokens`, which are all-time.

```bash
curl http://localhost:8000/admin/stats \
  -H "X-API-Key: your-secret-gateway-key"
```

Returns `overview`, `circuit_breakers`, `cost_breakdown`, `config`, `recent_audits` and `timestamp`.

### POST `/admin/reload` *(Auth required)*

Reload `config.yaml` at runtime. See [what a reload applies](#what-a-reload-applies).

```bash
curl -X POST http://localhost:8000/admin/reload \
  -H "X-API-Key: your-secret-gateway-key"
```

```json
{"status": "reloaded", "timestamp": "2026-08-20T18:00:00.000000+00:00"}
```

---

## ⚙️ Configuration Reference

The gateway behaviour is controlled by `config.yaml`. Secrets and connection settings come from environment variables (see `.env.example`).

```yaml
version: "1.0.0"

routing:
  default_chain: default            # the chain every request uses
  chains:
    default: [groq, gemini]         # try Groq first, fallback to Gemini
    groq_only: [groq]
    gemini_only: [gemini]
    gemini_first: [gemini, groq]    # reverse priority chain

providers:
  groq:
    timeout_seconds: 10
    models: [mixtral-8x7b-32768, llama-3.1-8b-instant]
    default_model: mixtral-8x7b-32768
    base_url: https://api.groq.com/openai/v1
  gemini:
    timeout_seconds: 15
    models: [gemini-1.5-flash, gemini-1.5-flash-8b]
    default_model: gemini-1.5-flash
    base_url: https://generativelanguage.googleapis.com/v1beta

circuit_breaker:
  failure_threshold: 5    # failures before OPEN
  window_seconds: 60      # counted from the first failure
  cooldown_seconds: 30    # OPEN → HALF_OPEN wait time

rate_limit:
  per_api_key:
    requests: 100
    window_seconds: 60
  per_ip:
    requests: 50
    window_seconds: 60

retry:
  max_attempts: 3
  base_delay_seconds: 0.1
  max_delay_seconds: 5.0
  multiplier: 2.0
  jitter: true

audit:
  enabled: true
  max_entries: 10000
  ttl_days: 7

cost_tracking:
  enabled: true
```

### What a reload applies

| Setting | Takes effect |
|---|---|
| `routing.*`, `providers.*.default_model` | On reload |
| `circuit_breaker`, `rate_limit`, `retry`, `audit.enabled`, `audit.max_entries` | On restart |
| `providers.*.timeout_seconds`, `providers.*.models`, `providers.*.base_url`, `retry.jitter`, `audit.ttl_days`, `cost_tracking.enabled` | Not used yet. The values are set in code. |

---

## 🔒 Security Model

| Concern | Implementation |
|---|---|
| **API Authentication** | `/v1/chat/completions` and `/admin/*` require an `X-API-Key` header that matches the `GATEWAY_API_KEY` env var. `/health`, `/v1/models`, `/metrics/` and the dashboard page are public. |
| **Payload Size Limit** | `ContentSizeLimitMiddleware` rejects requests with `Content-Length > 10 MB` before routing. |
| **IP Anonymisation** | Client IP addresses are SHA-256 hashed before being written to the Redis audit log. Rate limit keys hold the raw IP and API key for up to 60 seconds. |
| **API Key Masking** | Audit entries store only the first 8 characters of the API key. Use a longer key so this hides something. |
| **Proxy IP Resolution** | Rate limiting reads `CF-Connecting-IP` → `X-Forwarded-For` → `request.client.host` to correctly attribute requests behind proxies. |
| **Required Env Vars** | `GROQ_API_KEY` and `GEMINI_API_KEY` have no hardcoded fallback defaults. The server refuses to start if they are missing. |
| **Input Validation** | Pydantic schemas enforce `max_length` on all text fields and numeric bounds on `temperature` / `max_tokens`. |
| **Dependency Scanning** | `pip-audit` runs in CI on every push to detect known CVEs in dependencies. |

---

## 🧪 Testing

```bash
# Install dev dependencies
pip install -r requirements-dev.txt

# Run full suite with coverage
pytest tests/ -v --cov=app --cov-report=term-missing
```

### ⚡ OpenAI SDK Smoke Test

Verify full OpenAI SDK compatibility (streaming + non-streaming) against a running server:

```bash
# Start local gateway
uvicorn app.main:app --reload --port 8000

# Run smoke test script
python scripts/smoke_test.py
```

**Current test results:**


```
70 passed
91% overall code coverage on app/
```

Test suite structure:

| File | Coverage |
|---|---|
| `test_circuit_breaker.py` | All 7 CB state transitions (CLOSED→OPEN, OPEN→HALF_OPEN, HALF_OPEN→CLOSED, etc.) |
| `test_retry.py` | Retryable vs non-retryable error classification, backoff, exhaustion |
| `test_groq_adapter.py` | Response parsing, 429/500 vs 401 error mapping, timeout handling |
| `test_gemini_adapter.py` | System message extraction, role mapping, response parsing |
| `test_rate_limiter.py` | Per-key and per-IP limits, independent enforcement, TTL reset |
| `test_audit.py` | Required fields, key masking, LTRIM enforcement, disabled mode |
| `test_cost_tracker.py` | Pricing math, Redis key writes, daily TTL, accumulation |
| `test_router.py` | Model mapping, CB skip, fallback triggering, all-fail scenario |
| `test_metrics.py` | Metrics endpoint, histogram buckets, breaker gauge, counters |
| `test_api.py` | End-to-end: happy path, fallback, 503, 429, 401, 413, /health, /admin/stats, /admin/reload, /v1/models |

---

## 📊 Observability

Prometheus metrics are exposed at `GET /metrics/`. Keep the trailing slash: when the dashboard is bundled, `/metrics` returns `404`.

| Metric | Type | Labels |
|---|---|---|
| `gateway_requests_total` | Counter | `provider`, `model`, `status` (success, failed, rate_limited) |
| `gateway_request_duration_seconds` | Histogram | `provider`, `model` |
| `gateway_provider_requests_total` | Counter | `provider`, `outcome` (success, failure, skipped) |
| `gateway_circuit_breaker_state` | Gauge | `provider` (0=CLOSED, 1=OPEN, 2=HALF_OPEN) |
| `gateway_tokens_total` | Counter | `provider`, `model`, `type` (prompt, completion) |

Grafana is provisioned from `monitoring/grafana/` with panels for request rate, p95 latency, provider success rate, breaker state and token usage.

---

## 📁 Project Structure

```
PolyLLM/
├── app/
│   ├── api/
│   │   ├── middleware/
│   │   │   ├── content_size.py     # Payload size limit (10 MB)
│   │   │   ├── logging.py          # Structured request/response logging
│   │   │   └── request_id.py       # X-Request-ID injection
│   │   └── routes/
│   │       ├── admin.py            # GET /admin/stats, POST /admin/reload (auth required)
│   │       ├── chat.py             # POST /v1/chat/completions
│   │       ├── health.py           # GET /health
│   │       └── models.py           # GET /v1/models
│   ├── audit/logger.py             # Redis-backed audit logger (IP anonymised)
│   ├── config/
│   │   ├── loader.py               # ConfigLoader with async hot-reload lock
│   │   └── settings.py             # pydantic-settings (.env binding)
│   ├── cost/tracker.py             # Token & USD cost tracking
│   ├── models/
│   │   ├── errors.py               # GatewayError hierarchy
│   │   ├── request.py              # ChatRequest / Message (Pydantic v2)
│   │   └── response.py             # ChatResponse / GatewayMeta
│   ├── monitoring/metrics.py       # Prometheus metrics definitions
│   ├── providers/
│   │   ├── base.py                 # BaseProvider interface
│   │   ├── groq_adapter.py         # Groq HTTP adapter
│   │   └── gemini_adapter.py       # Gemini HTTP adapter (role mapping)
│   ├── rate_limit/limiter.py       # Fixed-window limiter per key and per IP
│   ├── resilience/
│   │   ├── circuit_breaker.py      # Redis-backed CB state machine
│   │   ├── retry.py                # Tenacity retry decorator factory
│   │   └── timeout.py              # Per-provider httpx timeouts
│   ├── routing/router.py           # Fallback routing orchestrator
│   ├── utils/network.py            # get_client_ip() proxy resolver
│   ├── dependencies.py             # FastAPI dependency injectors
│   └── main.py                     # App factory + lifespan
├── tests/                          # 70-test suite (unit + integration + e2e)
├── monitoring/
│   ├── prometheus.yml              # Scrape config
│   └── grafana/                    # Dashboard provisioning
├── dashboard/                      # React/Vite admin dashboard (bundled into FastAPI)
│   ├── src/
│   │   ├── components/             # Header, RoutingPanel, OverviewCards, AuditLogTable, ConfigPanel
│   │   ├── App.tsx                 # Polling, live and demo modes
│   │   ├── api.ts                  # Gateway client and sample data
│   │   └── providers.ts            # Provider names, colours, routing headline
│   └── tests/                      # node --test
├── docs/                           # Postman collection
├── scripts/smoke_test.py           # OpenAI SDK compatibility check
├── config.yaml                     # Runtime gateway config (hot-reloadable)
├── .env.example                    # Required environment variables template
├── Dockerfile                      # Multi-stage: Node builds React → Python serves both
├── docker-compose.yml              # Dev: Redis + Prometheus + Grafana
└── docker-compose.full.yml         # Full stack including gateway container
```

---

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch: `git checkout -b feat/my-feature`
3. Install pre-commit hooks: `pre-commit install`
4. Make changes and run tests: `pytest tests/ -v`
5. Open a pull request

---

## 📄 License

MIT License
