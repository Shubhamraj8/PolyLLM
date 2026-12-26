import React, { useState } from 'react'
import { Copy, Download } from 'lucide-react'
import { reloadConfig } from '../api'

interface ConfigPanelProps {
  config: Record<string, any>
  baseUrl: string
  apiKey: string
  isDemo: boolean
  onReloadSuccess: () => void
}

export const ConfigPanel: React.FC<ConfigPanelProps> = ({ config, baseUrl, apiKey, isDemo, onReloadSuccess }) => {
  const [isReloading, setIsReloading] = useState(false)
  const [reloadMsg, setReloadMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [copied, setCopied] = useState(false)

  const handleReload = async () => {
    setIsReloading(true)
    setReloadMsg(null)
    try {
      const res = await reloadConfig(baseUrl, apiKey)
      setReloadMsg({ type: 'success', text: `Reloaded at ${new Date(res.timestamp).toLocaleTimeString()}.` })
      onReloadSuccess()
    } catch (err: any) {
      setReloadMsg({
        type: 'error',
        text: `Reload failed (${err.message || 'no response'}). The gateway is still using its previous configuration.`,
      })
    } finally {
      setIsReloading(false)
    }
  }

  const handleCopy = async () => {
    await navigator.clipboard.writeText(JSON.stringify(config, null, 2))
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const handleDownload = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' }))
    const a = document.createElement('a')
    a.href = url; a.download = 'config.json'; a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <section aria-labelledby="config-title">
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <h1 id="config-title" className="text-2xl leading-tight font-bold sm:text-[32px]">Configuration</h1>
          <p className="mt-3 max-w-[60ch] leading-relaxed text-muted">
            {isDemo
              ? 'A sample of the configuration a live gateway reports.'
              : 'The config.yaml the gateway last loaded. Reloading applies routing changes right away. Breaker, rate limit, retry and audit changes need a restart.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={handleCopy} className="btn"><Copy className="size-4" /> {copied ? 'Copied' : 'Copy JSON'}</button>
          <button onClick={handleDownload} className="btn"><Download className="size-4" /> Download</button>
          {!isDemo && (
            <button onClick={handleReload} disabled={isReloading} className="btn btn-primary">
              {isReloading ? 'Reloading' : 'Reload config'}
            </button>
          )}
        </div>
      </div>

      <div role="status">
        {reloadMsg && (
          <p className="mt-6 flex items-center gap-3 rounded-md bg-raised px-4 py-3 text-[13px]">
            <span className={`size-2.5 shrink-0 rounded-full ${reloadMsg.type === 'success' ? 'bg-good' : 'bg-bad'}`} />
            {reloadMsg.text}
          </p>
        )}
      </div>

      <dl className="mt-8 divide-y divide-line border-y border-line">
        {Object.entries(config).map(([key, value]) => (
          <div key={key} className="grid gap-x-8 gap-y-3 py-5 sm:grid-cols-[14rem_minmax(0,1fr)]">
            <dt className="font-bold">{key}</dt>
            <dd className="overflow-x-auto font-mono text-[13px] leading-relaxed text-muted">
              <pre>{JSON.stringify(value, null, 2)}</pre>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
