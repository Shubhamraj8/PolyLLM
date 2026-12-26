import assert from 'node:assert/strict'
import { test } from 'node:test'
import { orderProviders, routingHeadline } from '../src/providers.ts'
import type { CircuitBreakerInfo } from '../src/types.ts'

const cb = (state: CircuitBreakerInfo['state']): CircuitBreakerInfo => ({
  state, failure_count: 0, failure_threshold: 5, cooldown_seconds: 30,
})
const chain = ['groq', 'gemini']

test('orderProviders follows the chain, keeps extras, ignores providers with no breaker', () => {
  const breakers = { gemini: cb('CLOSED'), other: cb('CLOSED'), groq: cb('CLOSED') }
  assert.deepEqual(orderProviders(breakers, ['groq', 'missing', 'gemini']), ['groq', 'gemini', 'other'])
  assert.deepEqual(orderProviders(breakers), ['gemini', 'other', 'groq'])
})

test('routingHeadline describes each breaker combination', () => {
  const say = (groq: CircuitBreakerInfo['state'], gemini: CircuitBreakerInfo['state']) =>
    routingHeadline({ groq: cb(groq), gemini: cb(gemini) }, chain)
  assert.equal(say('CLOSED', 'CLOSED'), 'All providers are taking requests')
  assert.equal(say('OPEN', 'CLOSED'), 'Groq is out. Requests go to Gemini.')
  assert.equal(say('CLOSED', 'OPEN'), 'Gemini is out. Requests go to Groq.')
  assert.equal(say('OPEN', 'OPEN'), 'Every provider is out. Requests are failing.')
  assert.equal(say('HALF_OPEN', 'CLOSED'), 'Groq is being tested after an outage')
  assert.equal(routingHeadline({}, []), 'No providers reported')
})
