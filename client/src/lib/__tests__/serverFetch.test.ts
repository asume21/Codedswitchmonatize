// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { serverFetch } from '../serverFetch'

const sent = () => vi.mocked(fetch).mock.calls[0]
beforeEach(() => vi.stubGlobal('fetch', vi.fn(async () => new Response('{}'))))
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear() })

describe('serverFetch', () => {
  it('sends the saved login key, the cookie and the caller’s own headers', async () => {
    localStorage.setItem('authToken', 'abc')
    await serverFetch('/api/x', { method: 'POST', headers: { 'Content-Type': 'application/json' } })
    const init = sent()[1]!
    const headers = new Headers(init.headers)
    expect(headers.get('Authorization')).toBe('Bearer abc')
    expect(headers.get('Content-Type')).toBe('application/json')
    expect(init).toMatchObject({ method: 'POST', credentials: 'include' })
  })

  it('sends no key for a guest', async () => {
    await serverFetch('/api/x')
    expect(new Headers(sent()[1]!.headers).has('Authorization')).toBe(false)
  })
})
