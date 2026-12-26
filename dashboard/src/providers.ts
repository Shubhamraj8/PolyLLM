import type { CircuitBreakerInfo } from './types'

const COLORS: Record<string, string> = {
  groq: 'var(--color-groq)',
  gemini: 'var(--color-gemini)',
}

export const providerColor = (id: string) => COLORS[id] ?? 'var(--color-muted)'

export const providerName = (id: string) => id.charAt(0).toUpperCase() + id.slice(1)

/** Providers in the order the default chain tries them, then any outside the chain. */
export function orderProviders(breakers: Record<string, CircuitBreakerInfo>, chain: string[] = []) {
  return [...chain.filter(p => p in breakers), ...Object.keys(breakers).filter(p => !chain.includes(p))]
}

/** One sentence for what the gateway is doing right now. `chain` is the default chain, in order. */
export function routingHeadline(breakers: Record<string, CircuitBreakerInfo>, chain: string[]) {
  const inState = (state: string) => chain.filter(p => breakers[p].state === state)
  const names = (ids: string[]) => ids.map(providerName).join(' and ')
  const open = inState('OPEN')
  const testing = inState('HALF_OPEN')

  if (chain.length === 0) return 'No providers reported'
  if (open.length === chain.length) return 'Every provider is out. Requests are failing.'
  if (open.length > 0) {
    const next = chain.find(p => breakers[p].state !== 'OPEN')!
    return `${names(open)} ${open.length > 1 ? 'are' : 'is'} out. Requests go to ${providerName(next)}.`
  }
  if (testing.length > 0) return `${names(testing)} ${testing.length > 1 ? 'are' : 'is'} being tested after an outage`
  return 'All providers are taking requests'
}
