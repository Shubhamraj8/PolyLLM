import React from 'react'
import type { CircuitBreakerInfo, GatewayStatsResponse } from '../types'
import { orderProviders, providerColor, providerName, routingHeadline } from '../providers'

interface RoutingPanelProps {
  stats: GatewayStatsResponse
  /** Only passed in demo mode. */
  onSimulate?: (provider: string, state: 'OPEN' | 'CLOSED') => void
}

const STATE = {
  CLOSED: { label: 'Closed', dot: 'bg-good', angle: 0 },
  HALF_OPEN: { label: 'Half open', dot: 'bg-warn', angle: -14 },
  OPEN: { label: 'Open', dot: 'bg-bad', angle: -34 },
}

/** One feeder of an electrical single-line diagram: bus side, breaker lever, provider side. */
const Feeder: React.FC<{ state: CircuitBreakerInfo['state']; color: string; share: number }> = ({ state, color, share }) => {
  const width = 2 + share * 6
  const isOpen = state === 'OPEN'
  return (
    <svg viewBox="0 0 200 64" className="h-16 w-full" preserveAspectRatio="xMinYMid meet" aria-hidden="true">
      <line x1="0" y1="32" x2="66" y2="32" stroke="var(--color-ink)" strokeWidth={width} />
      <line
        x1="124" y1="32" x2="200" y2="32" strokeWidth={width}
        stroke={isOpen ? 'var(--color-line)' : color}
        strokeDasharray={isOpen ? '6 6' : undefined}
      />
      <g
        className="transition-transform duration-300 ease-out motion-reduce:transition-none"
        style={{ transform: `rotate(${STATE[state].angle}deg)`, transformOrigin: '66px 32px' }}
      >
        <line x1="66" y1="32" x2="124" y2="32" stroke="var(--color-ink)" strokeWidth="4" strokeLinecap="round" />
      </g>
      <circle cx="66" cy="32" r="6" fill="var(--color-ink)" />
      <circle cx="124" cy="32" r="6" fill="var(--color-panel)" stroke={isOpen ? 'var(--color-muted)' : color} strokeWidth="3" />
    </svg>
  )
}

function stateDetail({ state, opened_at, cooldown_seconds }: CircuitBreakerInfo) {
  if (state === 'CLOSED') return 'Taking requests'
  if (state === 'HALF_OPEN') return 'Testing with the next request'
  const since = opened_at ? `Skipped since ${new Date(opened_at * 1000).toLocaleTimeString()}. ` : 'Skipped. '
  return `${since}Tries again after ${cooldown_seconds} s.`
}

const Figure: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div>
    <dt className="text-xs text-muted">{label}</dt>
    <dd className="mt-1">{value}</dd>
  </div>
)

export const RoutingPanel: React.FC<RoutingPanelProps> = ({ stats, onSimulate }) => {
  const { circuit_breakers: breakers, recent_audits: audits, cost_breakdown, config } = stats
  const chain: string[] = config.routing?.chains?.[config.routing?.default_chain] ?? []
  const providers = orderProviders(breakers, chain)
  const inChain = providers.filter(p => chain.includes(p))
  const spend = cost_breakdown as unknown as Record<string, number | undefined>

  return (
    <section aria-labelledby="routing-title">
      <h1 id="routing-title" className="text-2xl leading-tight font-bold text-balance sm:text-[32px]">
        {routingHeadline(breakers, inChain.length ? inChain : providers)}
      </h1>
      <p className="mt-3 max-w-[68ch] leading-relaxed text-muted">
        Each request tries the providers from top to bottom. When a provider keeps failing, its breaker opens and
        requests skip it.
      </p>

      {providers.length === 0 ? (
        <p className="mt-6 rounded-lg bg-panel p-6">The gateway reported no providers. Check the providers section in config.yaml.</p>
      ) : (
        <div className="mt-6 rounded-lg bg-panel p-4 sm:p-6">
          <p className="mb-3 text-[13px]">Incoming requests</p>
          {/* The thick left border is the bus bar every feeder connects to. */}
          <ol className="border-l-[6px] border-ink">
            {providers.map(provider => {
              const breaker = breakers[provider]
              const served = audits.filter(a => a.provider_used === provider)
              const average = served.reduce((sum, a) => sum + a.latency_ms, 0) / served.length
              const position = chain.indexOf(provider)
              const cost = spend[`${provider}_usd`]
              return (
                <li
                  key={provider}
                  className={`grid grid-cols-[minmax(0,10rem)_1fr] items-center gap-x-3 gap-y-3 py-4 xl:gap-x-5 ${
                    onSimulate ? 'xl:grid-cols-[12rem_8rem_1fr_15rem_9rem]' : 'xl:grid-cols-[12rem_8rem_1fr_17rem]'
                  }`}
                >
                  <Feeder
                    state={breaker.state}
                    color={providerColor(provider)}
                    share={audits.length ? served.length / audits.length : 0}
                  />

                  <div>
                    <h2 className="text-lg leading-tight font-bold">{providerName(provider)}</h2>
                    <p className="mt-1 text-xs text-muted">
                      {position < 0 ? 'Not in default chain' : position === 0 ? 'Tried first' : `Fallback ${position}`}
                    </p>
                  </div>

                  <dl className="col-span-2 grid grid-cols-3 gap-4 pl-4 xl:col-span-1 xl:pl-0">
                    <Figure label="Served" value={`${served.length} of ${audits.length}`} />
                    <Figure label="Average" value={served.length ? `${Math.round(average).toLocaleString()} ms` : 'None yet'} />
                    <Figure label="Total spend" value={cost === undefined ? 'Not tracked' : `$${cost.toFixed(4)}`} />
                  </dl>

                  <div className="col-span-2 pl-4 xl:col-span-1 xl:pl-0">
                    <p className="flex items-center gap-2">
                      <span className={`size-2.5 rounded-full ${STATE[breaker.state].dot}`} />
                      <span className="font-bold">{STATE[breaker.state].label}</span>
                      {/* The count expires after the failure window, so it says nothing once the breaker has opened. */}
                      {breaker.state === 'CLOSED' && (
                        <span className="text-xs text-muted">
                          {breaker.failure_count} of {breaker.failure_threshold} failures
                        </span>
                      )}
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-muted">{stateDetail(breaker)}</p>
                  </div>

                  {onSimulate && (
                    <div className="col-span-2 pl-4 xl:col-span-1 xl:pl-0">
                      <button
                        className="btn xl:w-full"
                        onClick={() => onSimulate(provider, breaker.state === 'OPEN' ? 'CLOSED' : 'OPEN')}
                      >
                        {breaker.state === 'OPEN' ? 'Reset' : 'Trip'} {providerName(provider)}
                      </button>
                    </div>
                  )}
                </li>
              )
            })}
          </ol>
        </div>
      )}
    </section>
  )
}
