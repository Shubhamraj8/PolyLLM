import React, { useState, useMemo } from 'react'
import { Download } from 'lucide-react'
import type { AuditEntry } from '../types'
import { providerColor, providerName } from '../providers'
import { Dropdown } from './Dropdown'

interface AuditLogTableProps {
  audits: AuditEntry[]
}

const PER_PAGE = 10

const SORTS = {
  timestamp: (a: AuditEntry) => new Date(a.timestamp || 0).getTime(),
  latency: (a: AuditEntry) => a.latency_ms,
  tokens: (a: AuditEntry) => a.total_tokens || 0,
  cost: (a: AuditEntry) => a.estimated_cost_usd || 0,
}
type SortCol = keyof typeof SORTS

const STATUS_FILTERS = [
  { id: 'all', label: 'All', test: () => true },
  { id: 'success', label: 'Succeeded', test: (a: AuditEntry) => isSuccess(a) },
  { id: 'error', label: 'Failed', test: (a: AuditEntry) => !isSuccess(a) },
] as const

const isSuccess = (a: AuditEntry) => a.http_status >= 200 && a.http_status < 300

const csvCell = (value: unknown) => `"${String(value ?? '').replaceAll('"', '""')}"`

const SortHeader: React.FC<{
  label: string
  active: boolean
  dir: 'asc' | 'desc'
  onSort: () => void
  numeric?: boolean
}> = ({ label, active, dir, onSort, numeric }) => (
  <th scope="col" aria-sort={active ? (dir === 'asc' ? 'ascending' : 'descending') : undefined} className={`px-3 font-normal ${numeric ? 'text-right' : ''}`}>
    <button onClick={onSort} className={`inline-flex min-h-10 items-center gap-1 hover:text-ink ${numeric ? 'flex-row-reverse' : ''} ${active ? 'text-ink' : ''}`}>
      {label}
      <span aria-hidden="true" className="w-3">{active ? (dir === 'asc' ? '↑' : '↓') : ''}</span>
    </button>
  </th>
)

export const AuditLogTable: React.FC<AuditLogTableProps> = ({ audits }) => {
  const [searchTerm, setSearchTerm] = useState('')
  const [filterProvider, setFilterProvider] = useState('all')
  const [filterStatus, setFilterStatus] = useState<(typeof STATUS_FILTERS)[number]['id']>('all')
  const [sortCol, setSortCol] = useState<SortCol>('timestamp')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')
  const [page, setPage] = useState(1)

  const providers = useMemo(() => [...new Set(audits.flatMap(a => a.provider_used ?? []))], [audits])

  const handleSort = (col: SortCol) => {
    if (sortCol === col) setSortDir(d => (d === 'asc' ? 'desc' : 'asc'))
    else { setSortCol(col); setSortDir('desc') }
    setPage(1)
  }

  // Everything but the status filter, so the status buttons can show their counts.
  const matching = useMemo(() => {
    const q = searchTerm.toLowerCase()
    return audits.filter(a =>
      (filterProvider === 'all' || a.provider_used === filterProvider) &&
      [a.request_id, a.model_requested, a.provider_used, a.ip].some(field => (field || '').toLowerCase().includes(q))
    )
  }, [audits, searchTerm, filterProvider])

  const filtered = useMemo(() => {
    const value = SORTS[sortCol]
    return matching
      .filter(STATUS_FILTERS.find(f => f.id === filterStatus)!.test)
      .sort((a, b) => (sortDir === 'asc' ? value(a) - value(b) : value(b) - value(a)))
  }, [matching, filterStatus, sortCol, sortDir])

  const totalPages = Math.max(1, Math.ceil(filtered.length / PER_PAGE))
  const currentPage = Math.min(page, totalPages)
  const start = (currentPage - 1) * PER_PAGE
  const paged = filtered.slice(start, start + PER_PAGE)

  const handleExport = () => {
    const csv = [
      ['Timestamp', 'Request ID', 'Model', 'Provider', 'Fallback', 'Latency (ms)', 'Tokens', 'Cost ($)', 'Status'],
      ...filtered.map(l => [
        l.timestamp, l.request_id, l.model_requested || l.model_used, l.provider_used,
        l.fallback_triggered ? 'Yes' : 'No', l.latency_ms, l.total_tokens || 0,
        (l.estimated_cost_usd || 0).toFixed(6), l.http_status,
      ]),
    ].map(row => row.map(csvCell).join(',')).join('\n')
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
    const a = document.createElement('a')
    a.href = url; a.download = `audit_log_${Date.now()}.csv`; a.click()
    URL.revokeObjectURL(url)
  }

  const sortProps = (col: SortCol) => ({ active: sortCol === col, dir: sortDir, onSort: () => handleSort(col) })

  return (
    <section aria-labelledby="requests-title">
      <h2 id="requests-title" className="text-lg font-bold">Recent requests</h2>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Filter by result" className="flex rounded-md border border-line p-0.5">
          {STATUS_FILTERS.map(({ id, label, test }) => (
            <button
              key={id}
              onClick={() => { setFilterStatus(id); setPage(1) }}
              aria-pressed={filterStatus === id}
              className={`min-h-8 rounded-sm px-3 text-[13px] transition-colors ${
                filterStatus === id ? 'bg-raised text-ink' : 'text-muted hover:text-ink'
              }`}
            >
              {label} <span className="ml-1 text-muted tabular-nums">{matching.filter(test).length}</span>
            </button>
          ))}
        </div>
        <Dropdown
          label="Filter by provider"
          value={filterProvider}
          onChange={v => { setFilterProvider(v); setPage(1) }}
          options={[{ value: 'all', label: 'All providers' }, ...providers.map(p => ({ value: p, label: providerName(p) }))]}
        />
        <input
          type="search"
          aria-label="Search requests"
          value={searchTerm}
          onChange={e => { setSearchTerm(e.target.value); setPage(1) }}
          placeholder="Search ID, model or IP hash"
          className="field w-full sm:w-64"
        />
        <button onClick={handleExport} disabled={filtered.length === 0} className="btn sm:ml-auto">
          <Download className="size-4" /> Export CSV
        </button>
      </div>

      <div className="relative mt-4 overflow-x-auto">
        <table className="w-full min-w-[60rem] text-left text-[13px]">
          <thead className="border-b border-line whitespace-nowrap text-muted">
            <tr>
              <SortHeader label="Time" {...sortProps('timestamp')} />
              <th scope="col" className="px-3 font-normal">Request</th>
              <th scope="col" className="px-3 font-normal">Model asked for</th>
              <th scope="col" className="px-3 font-normal">Route</th>
              <SortHeader label="Response time" numeric {...sortProps('latency')} />
              <SortHeader label="Tokens" numeric {...sortProps('tokens')} />
              <SortHeader label="Cost" numeric {...sortProps('cost')} />
              <th scope="col" className="px-3 text-right font-normal">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line/60">
            {paged.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-3 py-10 text-muted">
                  {audits.length === 0 ? 'No requests yet.' : 'No requests match these filters.'}
                </td>
              </tr>
            ) : (
              paged.map((log, idx) => (
                <tr key={log.request_id || idx} className="hover:bg-panel">
                  <td className="px-3 py-3 whitespace-nowrap text-muted tabular-nums">
                    {log.timestamp ? new Date(log.timestamp).toLocaleTimeString() : 'Unknown'}
                  </td>
                  <td className="px-3 py-3 font-mono text-xs whitespace-nowrap" title={log.request_id}>
                    {log.request_id ? log.request_id.slice(0, 13) : 'None'}
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap">{log.model_requested || log.model_used || 'Default'}</td>
                  <td className="px-3 py-3">
                    <Route log={log} />
                  </td>
                  <td className="px-3 py-3 text-right whitespace-nowrap tabular-nums">{log.latency_ms.toLocaleString()} ms</td>
                  <td className="px-3 py-3 text-right tabular-nums">{(log.total_tokens || 0).toLocaleString()}</td>
                  <td className="px-3 py-3 text-right tabular-nums">${(log.estimated_cost_usd || 0).toFixed(5)}</td>
                  <td className="px-3 py-3 text-right whitespace-nowrap tabular-nums">
                    <span className={`mr-2 inline-block size-2 rounded-full ${isSuccess(log) ? 'bg-good' : 'bg-bad'}`} />
                    {isSuccess(log) ? 'OK' : 'Failed'} {log.http_status}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div className="mt-4 flex items-center justify-between gap-4">
          <span className="text-[13px] text-muted tabular-nums">
            {start + 1} to {start + paged.length} of {filtered.length}
          </span>
          <div className="flex gap-2">
            <button onClick={() => setPage(currentPage - 1)} disabled={currentPage === 1} className="btn">Previous</button>
            <button onClick={() => setPage(currentPage + 1)} disabled={currentPage === totalPages} className="btn">Next</button>
          </div>
        </div>
      )}
    </section>
  )
}

/** Providers in the order they were tried. The ones that failed are struck through. */
const Route: React.FC<{ log: AuditEntry }> = ({ log }) => (
  <>
    <span className="flex flex-wrap items-center gap-x-2">
      {!log.providers_tried?.length && <span className="text-muted">None tried</span>}
      {(log.providers_tried ?? []).map((provider, i) => {
        const answered = provider === log.provider_used
        return (
          <React.Fragment key={provider}>
            {i > 0 && <span className="text-muted">then</span>}
            <span className="flex items-center gap-1.5">
              <span className="size-2 rounded-full" style={{ backgroundColor: answered ? providerColor(provider) : 'var(--color-line)' }} />
              {answered ? providerName(provider) : <s className="text-muted">{providerName(provider)}<span className="sr-only"> (failed)</span></s>}
            </span>
          </React.Fragment>
        )
      })}
      {/* Only the fallback was contacted: the providers before it were skipped by an open breaker. */}
      {log.fallback_triggered && log.providers_tried?.length === 1 && <span className="text-muted">as fallback</span>}
    </span>
    {log.error && <span className="mt-1 block text-xs text-muted">{log.error}</span>}
  </>
)
