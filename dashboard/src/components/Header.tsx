import React, { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import type { Tab } from '../App'
import { Dropdown } from './Dropdown'

interface Connection {
  baseUrl: string
  apiKey: string
}

interface HeaderProps {
  connection: Connection
  onConnect: (connection: Connection) => void
  refreshSecs: number
  setRefreshSecs: (secs: number) => void
  onRefresh: () => void
  isFetching: boolean
  status: 'live' | 'demo' | 'offline' | 'connecting'
  lastUpdated?: string
  onToggleDemo: () => void
  tab: Tab
  setTab: (tab: Tab) => void
}

const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'config', label: 'Configuration' },
]

const STATUS = {
  live: { label: 'Live', dot: 'bg-good' },
  demo: { label: 'Demo', dot: 'bg-warn' },
  offline: { label: 'Offline', dot: 'bg-bad' },
  connecting: { label: 'Connecting', dot: 'bg-muted' },
}

export const Header: React.FC<HeaderProps> = ({
  connection, onConnect, refreshSecs, setRefreshSecs, onRefresh, isFetching,
  status, lastUpdated, onToggleDemo, tab, setTab,
}) => {
  const [showConnection, setShowConnection] = useState(false)

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    onConnect({ baseUrl: String(data.get('baseUrl')).trim(), apiKey: String(data.get('apiKey')) })
    setShowConnection(false)
  }

  return (
    <header className="pt-5 pb-8">
      <div className="flex flex-wrap items-center gap-x-8 gap-y-4">
        <span className="text-lg font-bold">PolyLLM</span>

        <nav aria-label="Main" className="flex gap-1">
          {TABS.map(({ id, label }) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              aria-current={tab === id ? 'page' : undefined}
              className={`min-h-9 rounded-md px-3 text-[13px] transition-colors ${
                tab === id ? 'bg-raised text-ink' : 'text-muted hover:text-ink'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>

        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          <span className="mr-2 flex items-center gap-2 text-[13px]">
            <span className={`size-2 rounded-full ${STATUS[status].dot}`} />
            {STATUS[status].label}
            {status === 'live' && lastUpdated && (
              <span className="hidden text-muted tabular-nums sm:inline">{new Date(lastUpdated).toLocaleTimeString()}</span>
            )}
          </span>
          {status !== 'demo' && (
            <button onClick={onRefresh} aria-label="Refresh now" title="Refresh now" className="btn w-9 px-0">
              <RefreshCw className={`size-4 ${isFetching ? 'motion-safe:animate-spin' : ''}`} />
            </button>
          )}
          <button onClick={() => setShowConnection(s => !s)} aria-expanded={showConnection} aria-controls="connection" className="btn">
            Connection
          </button>
          <button onClick={onToggleDemo} className="btn">
            {status === 'demo' ? 'Go live' : 'Show demo'}
          </button>
        </div>
      </div>

      {showConnection && (
        <form
          id="connection"
          onSubmit={handleSubmit}
          className="mt-5 grid items-end gap-4 rounded-lg bg-panel p-5 sm:grid-cols-[2fr_1fr_auto_auto]"
        >
          <label className="grid gap-2 text-[13px]">
            Gateway URL
            <input name="baseUrl" type="url" required defaultValue={connection.baseUrl} className="field w-full bg-ground" />
          </label>
          <label className="grid gap-2 text-[13px]">
            API key
            <input name="apiKey" type="password" autoComplete="off" required defaultValue={connection.apiKey} className="field w-full bg-ground" />
          </label>
          <div className="grid gap-2 text-[13px]">
            <span aria-hidden="true">Refresh</span>
            <Dropdown
              label="Refresh interval"
              value={String(refreshSecs)}
              onChange={v => setRefreshSecs(Number(v))}
              options={[
                { value: '0', label: 'Off' },
                { value: '3', label: 'Every 3 s' },
                { value: '5', label: 'Every 5 s' },
                { value: '10', label: 'Every 10 s' },
              ]}
            />
          </div>
          <button type="submit" className="btn btn-primary">Connect</button>
        </form>
      )}
    </header>
  )
}
