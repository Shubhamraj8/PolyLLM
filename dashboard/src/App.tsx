import { useState, useEffect, useCallback } from 'react'
import { Header } from './components/Header'
import { OverviewCards } from './components/OverviewCards'
import { RoutingPanel } from './components/RoutingPanel'
import { AuditLogTable } from './components/AuditLogTable'
import { ConfigPanel } from './components/ConfigPanel'
import { fetchStats, getMockStats } from './api'
import type { GatewayStatsResponse } from './types'

export type Tab = 'overview' | 'config'

const SAMPLE = getMockStats()
// The built dashboard is served by the gateway itself, so it talks to its own origin.
const DEFAULT_URL = import.meta.env.DEV ? 'http://localhost:8000' : window.location.origin

export function App() {
  const [connection, setConnection] = useState({ baseUrl: DEFAULT_URL, apiKey: 'dev-key' })
  const [refreshSecs, setRefreshSecs] = useState(5)
  const [tab, setTab] = useState<Tab>('overview')

  const [live, setLive] = useState<GatewayStatsResponse | null>(null)
  const [demo, setDemo] = useState<GatewayStatsResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isFetching, setIsFetching] = useState(false)

  const stats = demo ?? live ?? SAMPLE
  const isDemo = demo !== null

  const loadData = useCallback(async () => {
    setIsFetching(true)
    try {
      setLive(await fetchStats(connection.baseUrl, connection.apiKey))
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setIsFetching(false)
    }
  }, [connection])

  useEffect(() => {
    if (isDemo) return
    loadData()
    if (!refreshSecs) return
    const interval = setInterval(loadData, refreshSecs * 1000)
    return () => clearInterval(interval)
  }, [isDemo, refreshSecs, loadData])

  const handleConnect = (next: typeof connection) => {
    setLive(null)
    setDemo(null)
    setError(null)
    setConnection(next)
  }

  // Demo only: the gateway has no endpoint to force a breaker.
  const simulateBreaker = (provider: string, state: 'OPEN' | 'CLOSED') => {
    const breaker = stats.circuit_breakers[provider]
    setDemo({
      ...stats,
      circuit_breakers: {
        ...stats.circuit_breakers,
        [provider]: {
          ...breaker,
          state,
          failure_count: state === 'OPEN' ? breaker.failure_threshold : 0,
          opened_at: state === 'OPEN' ? Date.now() / 1000 : null,
        },
      },
    })
  }

  const status = isDemo ? 'demo' : error ? 'offline' : live ? 'live' : 'connecting'

  let notice: string | null = null
  if (isDemo) {
    notice = 'Demo mode with sample data. Trip a breaker to see how routing reacts. Nothing here reaches the gateway.'
  } else if (error && live) {
    notice = `Lost the gateway (${error}). Showing data from ${new Date(live.timestamp).toLocaleTimeString()}.`
  } else if (error) {
    notice = `Can't load data from ${connection.baseUrl} (${error}). Showing sample data. Check the URL and API key under Connection.`
  }

  return (
    <div className="mx-auto flex min-h-screen max-w-7xl flex-col px-4 sm:px-8">
      <Header
        connection={connection}
        onConnect={handleConnect}
        refreshSecs={refreshSecs}
        setRefreshSecs={setRefreshSecs}
        onRefresh={loadData}
        isFetching={isFetching}
        status={status}
        lastUpdated={live?.timestamp}
        onToggleDemo={() => setDemo(isDemo ? null : getMockStats())}
        tab={tab}
        setTab={setTab}
      />

      <div role="status">
        {notice && <p className="mb-8 rounded-md bg-raised px-4 py-3 text-[13px] leading-relaxed">{notice}</p>}
      </div>

      <main className="flex-1 pb-16">
        {status === 'connecting' ? (
          <p className="text-muted">Connecting to {connection.baseUrl}</p>
        ) : tab === 'overview' ? (
          <div className="space-y-14">
            <RoutingPanel stats={stats} onSimulate={isDemo ? simulateBreaker : undefined} />
            <OverviewCards overview={stats.overview} audits={stats.recent_audits} />
            <AuditLogTable audits={stats.recent_audits} />
          </div>
        ) : (
          <ConfigPanel
            config={stats.config}
            baseUrl={connection.baseUrl}
            apiKey={connection.apiKey}
            isDemo={isDemo}
            onReloadSuccess={loadData}
          />
        )}
      </main>
    </div>
  )
}

export default App
