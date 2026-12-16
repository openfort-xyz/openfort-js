import axios from 'axios'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EmbeddedState, OAuthProvider } from '../types/types'
import { Openfort } from './openfort'

const originalAdapter = axios.defaults.adapter
afterEach(() => {
  axios.defaults.adapter = originalAdapter
})

function client(project: string) {
  return new Openfort({
    baseConfiguration: { publishableKey: `pk_test_${project}` },
    overrides: { backendUrl: `https://${project}.example.test` },
    disableTelemetry: true,
  })
}

function trackRequests() {
  const requests: string[] = []
  axios.defaults.adapter = async (config) => {
    const url = new URL(config.url!)
    requests.push(url.hostname + url.pathname)
    const user = { id: 'usr_example', isAnonymous: false, email: 'user@example.test' }
    const data = url.pathname.endsWith('/get-session')
      ? { session: {}, user }
      : url.pathname.endsWith('/me')
        ? { ...user, metadata: { role: 'test' } }
        : { data: [] }
    return { data, status: 200, statusText: 'OK', headers: {}, config }
  }
  return requests
}

describe('SDK context', () => {
  it('clears a restored session locally when logout precedes initialization', async () => {
    const requests = trackRequests()
    await client('first').auth.storeCredentials({ userId: 'usr_example' })
    const restored = client('first')
    await restored.auth.logout()
    expect(await restored.embeddedWallet.getEmbeddedState()).toBe(EmbeddedState.UNAUTHENTICATED)
    expect(requests).toEqual([])
    await restored.auth.storeCredentials({ userId: 'usr_example' })
    await restored.auth.logout()
    expect(requests).toEqual(['first.example.test/iam/v2/auth/sign-out'])
  })

  it('coalesces concurrent refreshes within each project while keeping projects separate', async () => {
    const requests = trackRequests()
    const first = client('first')
    const second = client('second')
    expect(first.embeddedWallet.getURL()).toContain('/pk_test_first')
    expect(second.embeddedWallet.getURL()).toContain('/pk_test_second')
    for (const sdk of [first, second]) await sdk.auth.storeCredentials({ userId: 'usr_example' })
    await Promise.all([
      first.validateAndRefreshToken(),
      second.validateAndRefreshToken(),
      first.validateAndRefreshToken(),
    ])
    expect(requests.sort()).toEqual([
      'first.example.test/iam/v2/auth/get-session',
      'second.example.test/iam/v2/auth/get-session',
    ])
  })

  it('validates once per list request and uses the session for linking, but still fetches user metadata', async () => {
    const requests = trackRequests()
    const sdk = client('first')
    await sdk.auth.storeCredentials({ userId: 'usr_example' })
    await expect(sdk.embeddedWallet.list()).resolves.toEqual([])
    expect(requests).toHaveLength(2)
    expect(requests[0]).toMatch(/get-session$/)
    await sdk.auth.initLinkOAuth({ provider: OAuthProvider.GOOGLE, redirectTo: 'https://example.test' })
    await expect(
      sdk.auth.addEmail({ email: 'example@example.test', callbackURL: 'https://example.test' })
    ).rejects.toThrow('User already has an email')
    expect(requests.some((url) => url.endsWith('/me'))).toBe(false)
    expect((await sdk.user.get()).metadata).toEqual({ role: 'test' })
    expect(requests.at(-1)).toMatch(/\/me$/)
  })

  it('supports prototype methods and takes a snapshot before dispatching a state change', async () => {
    const { embeddedWallet } = client('first')
    const original = vi.fn()
    const next = vi.fn()
    const unsubscribers: Array<() => void> = []
    class Listener {
      onChange(state: EmbeddedState) {
        original(state)
        unsubscribers.push(embeddedWallet.watchEmbeddedState({ onChange: next }))
      }
    }
    unsubscribers.push(embeddedWallet.watchEmbeddedState(new Listener()))
    try {
      await vi.waitFor(() => expect(original).toHaveBeenCalledWith(EmbeddedState.UNAUTHENTICATED))
      expect(next).not.toHaveBeenCalled()
    } finally {
      for (const unsubscribe of unsubscribers) unsubscribe()
    }
  })

  it('isolates state watchers and unsubscribes each listener independently', async () => {
    const first = client('first')
    const second = client('second')
    await first.auth.storeCredentials({ userId: 'usr_example' })
    const changesA = vi.fn()
    const changesB = vi.fn()
    const unwatchA = first.embeddedWallet.watchEmbeddedState({ onChange: changesA })
    const unwatchB = second.embeddedWallet.watchEmbeddedState({ onChange: changesB })
    try {
      await vi.waitFor(() => {
        expect(changesA).toHaveBeenCalledWith(EmbeddedState.EMBEDDED_SIGNER_NOT_CONFIGURED, undefined)
        expect(changesB).toHaveBeenCalledWith(EmbeddedState.UNAUTHENTICATED, undefined)
      })
      expect(changesA).toHaveBeenCalledOnce()
      expect(changesB).toHaveBeenCalledOnce()
    } finally {
      unwatchA()
      unwatchB()
    }
  })
})
