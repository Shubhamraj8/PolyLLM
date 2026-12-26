import type { AuditEntry, GatewayStatsResponse } from './types'

// Sample requests, newest first: [seconds ago, model asked for, provider that answered, latency ms, tokens]
const SAMPLE_REQUESTS: [number, string, 'groq' | 'gemini' | null, number, number][] = [
  [12, 'gpt-4', 'groq', 215, 205],
  [45, 'gpt-4', 'gemini', 480, 530],
  [90, 'gpt-3.5-turbo', 'groq', 142, 105],
  [118, 'gpt-3.5-turbo', 'groq', 156, 98],
  [164, 'gpt-4', 'groq', 231, 340],
  [201, 'gpt-4', 'gemini', 512, 610],
  [239, 'gpt-4', null, 1240, 0],
  [252, 'gpt-4', 'gemini', 655, 720],
  [310, 'gpt-3.5-turbo', 'groq', 138, 90],
  [366, 'gpt-4', 'groq', 224, 260],
  [402, 'gpt-3.5-turbo', 'groq', 149, 121],
  [455, 'gpt-4', 'groq', 208, 198],
  [498, 'gpt-4', 'groq', 262, 415],
  [540, 'gpt-3.5-turbo', 'groq', 133, 84],
  [603, 'gpt-4', 'gemini', 437, 388],
  [655, 'gpt-4', 'groq', 219, 230],
  [702, 'gpt-3.5-turbo', 'groq', 151, 112],
  [748, 'gpt-4', 'groq', 243, 301],
]

export async function fetchStats(
  baseUrl: string,
  apiKey: string
): Promise<GatewayStatsResponse> {
  const url = `${baseUrl.replace(/\/$/, '')}/admin/stats`
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      'X-API-Key': apiKey,
      'Content-Type': 'application/json',
    },
  })

  if (!res.ok) {
    throw new Error(`HTTP error ${res.status}: ${res.statusText}`)
  }

  return res.json()
}

export async function reloadConfig(
  baseUrl: string,
  apiKey: string
): Promise<{ status: string; timestamp: string }> {
  const url = `${baseUrl.replace(/\/$/, '')}/admin/reload`
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'X-API-Key': apiKey,
      'Content-Type': 'application/json',
    },
  })

  if (!res.ok) {
    throw new Error(`HTTP error ${res.status}: ${res.statusText}`)
  }

  return res.json()
}

export function getMockStats(): GatewayStatsResponse {
  const now = new Date().toISOString()
  const audits = SAMPLE_REQUESTS.map(([secondsAgo, model, provider, latency, tokens], i): AuditEntry => ({
    request_id: `req-sample-${String(i + 1).padStart(2, '0')}`,
    timestamp: new Date(Date.now() - secondsAgo * 1000).toISOString(),
    ip: '5e884898da280471',
    api_key_prefix: 'dev-key...',
    model_requested: model,
    provider_used: provider,
    model_used: provider && (provider === 'groq' ? 'mixtral-8x7b-32768' : 'gemini-1.5-flash'),
    fallback_triggered: provider !== 'groq',
    providers_tried: provider === 'groq' ? ['groq'] : ['groq', 'gemini'],
    status: provider ? 'success' : 'failed',
    http_status: provider ? 200 : 503,
    latency_ms: latency,
    prompt_tokens: Math.round(tokens * 0.6),
    completion_tokens: tokens - Math.round(tokens * 0.6),
    total_tokens: tokens,
    estimated_cost_usd: provider === 'gemini' ? tokens * 1.5e-7 : 0,
    error: provider ? null : 'All providers failed',
  }))
  const failed = audits.filter(a => a.status === 'failed').length
  return {
    overview: {
      total_requests_recorded: audits.length,
      total_cost_usd: 0.04182,
      error_rate_percent: (failed / audits.length) * 100,
      avg_latency_ms: audits.reduce((sum, a) => sum + a.latency_ms, 0) / audits.length,
      total_tokens: 458200,
    },
    circuit_breakers: {
      groq: {
        state: 'CLOSED',
        failure_count: 0,
        failure_threshold: 5,
        cooldown_seconds: 30,
        opened_at: null,
      },
      gemini: {
        state: 'CLOSED',
        failure_count: 0,
        failure_threshold: 5,
        cooldown_seconds: 30,
        opened_at: null,
      },
    },
    cost_breakdown: {
      total_usd: 0.04182,
      groq_usd: 0.0,
      gemini_usd: 0.04182,
      tokens_total: 458200,
    },
    config: {
      version: '1.0.0',
      routing: {
        default_chain: 'default',
        chains: {
          default: ['groq', 'gemini'],
          gemini_first: ['gemini', 'groq'],
        },
      },
      providers: {
        groq: {
          timeout_seconds: 10,
          models: ['mixtral-8x7b-32768', 'llama-3.1-8b-instant'],
          default_model: 'mixtral-8x7b-32768',
        },
        gemini: {
          timeout_seconds: 15,
          models: ['gemini-1.5-flash', 'gemini-1.5-flash-8b'],
          default_model: 'gemini-1.5-flash',
        },
      },
      circuit_breaker: {
        failure_threshold: 5,
        window_seconds: 60,
        cooldown_seconds: 30,
      },
      rate_limit: {
        per_api_key: { requests: 100, window_seconds: 60 },
        per_ip: { requests: 200, window_seconds: 60 },
      },
    },
    recent_audits: audits,
    timestamp: now,
  }
}
