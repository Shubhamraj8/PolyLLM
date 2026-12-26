import React from 'react'
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { AuditEntry, OverviewData } from '../types'
import { providerColor, providerName } from '../providers'

interface OverviewCardsProps {
  overview: OverviewData
  audits: AuditEntry[]
}

const time = (timestamp: string) => new Date(timestamp).toLocaleTimeString()
const shortTime = (timestamp: string) => new Date(timestamp).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const barColor = (a: AuditEntry) => (a.provider_used ? providerColor(a.provider_used) : 'var(--color-bad)')
const outcome = (a: AuditEntry) => (a.provider_used ? providerName(a.provider_used) : 'Failed')

const LatencyTooltip = ({ active, payload }: { active?: boolean; payload?: readonly { payload?: AuditEntry }[] }) => {
  const audit = payload?.[0]?.payload
  if (!active || !audit) return null
  return (
    <div className="rounded-md border border-line bg-ground px-3 py-2 text-xs">
      <p className="text-sm font-bold">{audit.latency_ms.toLocaleString()} ms</p>
      <p className="mt-1 flex items-center gap-2">
        <span className="h-0.5 w-3" style={{ backgroundColor: barColor(audit) }} />
        {outcome(audit)}
      </p>
      <p className="mt-1 text-muted">{time(audit.timestamp)}</p>
    </div>
  )
}

const LatencyChart: React.FC<{ audits: AuditEntry[] }> = ({ audits }) => {
  const oldestFirst = [...audits].reverse()
  // Fixed order, failures last, so the legend does not reshuffle as new requests arrive.
  const legend = [...new Map(audits.map(a => [outcome(a), barColor(a)]))].sort(
    ([a], [b]) => Number(a === 'Failed') - Number(b === 'Failed') || a.localeCompare(b)
  )

  // A request that times out on every provider can take 100x longer and flatten every other bar, so cut the scale.
  const slowestServed = Math.max(0, ...audits.filter(a => a.provider_used).map(a => a.latency_ms))
  const cutBars = slowestServed ? audits.filter(a => a.latency_ms > slowestServed * 3).length : 0

  return (
    <div className="min-w-0">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
        <h2 className="text-lg font-bold">Response time per request, in ms</h2>
        <ul className="flex gap-4 text-xs text-muted">
          {legend.map(([label, color]) => (
            <li key={label} className="flex items-center gap-2">
              <span className="size-2.5 rounded-xs" style={{ backgroundColor: color }} />
              {label}
            </li>
          ))}
        </ul>
      </div>
      {audits.length === 0 ? (
        <p className="py-16 text-muted">No requests yet. Send one to /v1/chat/completions and it will appear here.</p>
      ) : (
        <div className="h-60">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={oldestFirst} margin={{ top: 4, right: 28, left: 0, bottom: 0 }} barCategoryGap={2}>
              <CartesianGrid vertical={false} stroke="var(--color-line)" />
              <XAxis
                dataKey="timestamp" tickFormatter={shortTime} minTickGap={48} tickLine={false}
                axisLine={{ stroke: 'var(--color-line)' }} tick={{ fill: 'var(--color-muted)', fontSize: 12 }}
              />
              <YAxis
                width={56} tickLine={false} axisLine={false} tick={{ fill: 'var(--color-muted)', fontSize: 12 }}
                tickFormatter={(v: number) => v.toLocaleString()}
                domain={[0, cutBars ? Math.ceil(slowestServed / 200) * 200 : 'auto']} allowDataOverflow={cutBars > 0}
              />
              <Tooltip content={LatencyTooltip} cursor={{ fill: 'var(--color-raised)' }} isAnimationActive={false} />
              <Bar dataKey="latency_ms" maxBarSize={24} minPointSize={3} radius={[4, 4, 0, 0]} isAnimationActive={false}>
                {oldestFirst.map(a => <Cell key={a.request_id} fill={barColor(a)} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
      {cutBars > 0 && (
        <p className="mt-3 text-xs text-muted">
          {cutBars === 1 ? '1 failed request runs' : `${cutBars} failed requests run`} past the top of this scale. Exact
          times are in the table below.
        </p>
      )}
    </div>
  )
}

const Figure: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="flex items-baseline justify-between gap-4 py-2">
    <dt className="text-muted">{label}</dt>
    <dd className="text-xl">{value}</dd>
  </div>
)

export const OverviewCards: React.FC<OverviewCardsProps> = ({ overview, audits }) => (
  <section className="grid gap-10 lg:grid-cols-[17rem_minmax(0,1fr)] lg:gap-14">
    <div className="grid gap-6 sm:grid-cols-2 sm:gap-x-14 lg:grid-cols-1 lg:content-start">
      <div>
        <h2 className="mb-2 text-lg font-bold">Last {overview.total_requests_recorded} requests</h2>
        <dl>
          <Figure label="Failed" value={`${overview.error_rate_percent.toFixed(1)}%`} />
          <Figure label="Used a fallback" value={String(audits.filter(a => a.fallback_triggered).length)} />
          <Figure label="Average response" value={`${Math.round(overview.avg_latency_ms).toLocaleString()} ms`} />
        </dl>
      </div>
      <div>
        <h2 className="mb-2 text-lg font-bold">All time</h2>
        <dl>
          <Figure label="Tokens" value={overview.total_tokens.toLocaleString()} />
          <Figure label="Spend" value={`$${overview.total_cost_usd.toFixed(4)}`} />
        </dl>
      </div>
    </div>
    <LatencyChart audits={audits} />
  </section>
)
