import { describe, expect, it, vi } from 'vitest'
import { makeStorage } from '../../__tests__/fixtures/storage'
import { OpenfortEvents } from '../../types/types'
import TypedEventEmitter from '../../utils/typedEventEmitter'
import { JsonRpcError } from './JsonRpcError'

// The connection-loss tests only need personalSign to resolve; the real
// implementation pulls in signing helpers they don't exercise.
vi.mock('./personalSign', () => ({
  personalSign: vi.fn().mockResolvedValue('0xsignature'),
}))

import { EvmProvider } from './evmProvider'
import { personalSign } from './personalSign'

// Build an EvmProvider whose signer initialization rejects asynchronously.
// `eth_signTransaction` awaits `ensureSigner()` right after an (empty) storage
// read, so the rejection happens INSIDE the method handler — exercising whether
// request() awaits and wraps it, or lets the raw error leak.
const makeProvider = (ensureSigner: () => Promise<unknown>): EvmProvider =>
  new EvmProvider({
    storage: { get: vi.fn().mockResolvedValue(null) },
    ensureSigner,
    backendApiClients: {},
    // A real emitter, not `{ on }`: the provider now forwards this to the
    // signing helpers, which emit on it.
    openfortEventEmitter: new TypedEventEmitter(),
    validateAndRefreshSession: vi.fn().mockResolvedValue(undefined),
  } as unknown as ConstructorParameters<typeof EvmProvider>[0])

describe('EvmProvider.request error handling', () => {
  it('wraps an async failure as JsonRpcError (regression: request() must await the method handler)', async () => {
    const provider = makeProvider(() => Promise.reject(new Error('boom async failure')))
    await expect(provider.request({ method: 'eth_signTransaction', params: [{}] })).rejects.toBeInstanceOf(JsonRpcError)
  })

  it('rejects Object prototype names like any other unknown RPC method', async () => {
    const provider = makeProvider(vi.fn())
    await expect(provider.request({ method: 'constructor' })).rejects.toMatchObject({ code: 4200 })
  })

  it('normalizes a known node message on the wrapped error', async () => {
    const provider = makeProvider(() =>
      Promise.reject(new Error('processing response error ... insufficient funds for gas * price + value'))
    )
    await expect(provider.request({ method: 'eth_signTransaction', params: [{}] })).rejects.toThrow(
      /^Insufficient funds:/
    )
  })

  it('preserves an already-wrapped JsonRpcError unchanged', async () => {
    const inner = new JsonRpcError(4100, 'Unauthorized - call eth_requestAccounts first')
    const provider = makeProvider(() => Promise.reject(inner))
    await expect(provider.request({ method: 'eth_signTransaction', params: [{}] })).rejects.toBe(inner)
  })
})

describe('EvmProvider signer cache vs connection loss', () => {
  function makeCachedSignerProvider() {
    const storage = makeStorage()
    // personal_sign requires a stored account before it touches the signer.
    vi.mocked(storage.get).mockResolvedValue(JSON.stringify({ id: 'acc_1', chainId: 1, address: '0xabc' }))

    const openfortEventEmitter = new TypedEventEmitter<any>()
    const ensureSigner = vi.fn(async () => ({}) as any)

    const provider = new EvmProvider({
      storage,
      backendApiClients: {} as any,
      openfortEventEmitter,
      ensureSigner,
      validateAndRefreshSession: vi.fn().mockResolvedValue(undefined),
    })

    return { provider, openfortEventEmitter, ensureSigner }
  }

  it.each(['logout', 'rpc-timeout'])('uses the wallet’s replacement signer after %s', async (reason) => {
    const { provider, openfortEventEmitter, ensureSigner } = makeCachedSignerProvider()
    const oldSigner = { sign: vi.fn() }
    const replacement = { sign: vi.fn() }
    ensureSigner.mockResolvedValue(oldSigner)
    const request = { method: 'personal_sign', params: ['0xmsg', '0xabc'] }
    await provider.request(request)
    expect(personalSign).toHaveBeenLastCalledWith(expect.objectContaining({ signer: oldSigner }))
    if (reason === 'logout') openfortEventEmitter.emit(OpenfortEvents.ON_LOGOUT)
    else openfortEventEmitter.emit(OpenfortEvents.ON_EMBEDDED_WALLET_CONNECTION_LOST, { reason })
    ensureSigner.mockResolvedValue(replacement)
    await provider.request(request)
    expect(personalSign).toHaveBeenLastCalledWith(expect.objectContaining({ signer: replacement }))
  })

  it('picks up a replacement even if the signer failed without a connection-lost event', async () => {
    const { provider, ensureSigner } = makeCachedSignerProvider()
    const request = { method: 'personal_sign', params: ['0xmsg', '0xabc'] }
    await provider.request(request)
    const replacement = { sign: vi.fn() }
    ensureSigner.mockResolvedValue(replacement)
    await provider.request(request)
    expect(personalSign).toHaveBeenLastCalledWith(expect.objectContaining({ signer: replacement }))
  })

  it('drops the cached RPC provider on logout (its chainId is derived from the logged-in account)', async () => {
    const { provider, openfortEventEmitter } = makeCachedSignerProvider()

    const before = await provider.getRpcProvider()
    expect(await provider.getRpcProvider()).toBe(before)

    openfortEventEmitter.emit(OpenfortEvents.ON_LOGOUT)

    // The next session may be a different account on a different chain —
    // serving the previous session's provider would hit the wrong network.
    expect(await provider.getRpcProvider()).not.toBe(before)
  })
})

describe('EvmProvider RPC endpoint resolution', () => {
  const makeProviderOnChain = (chainId: number, chains?: Record<number, string>) => {
    const storage = makeStorage()
    vi.mocked(storage.get).mockResolvedValue(JSON.stringify({ id: 'acc_1', chainId, address: '0xabc' }))

    return new EvmProvider({
      storage,
      backendApiClients: {} as any,
      openfortEventEmitter: new TypedEventEmitter<any>(),
      ensureSigner: vi.fn(async () => ({}) as any),
      validateAndRefreshSession: vi.fn().mockResolvedValue(undefined),
      chains,
    })
  }

  it('uses the built-in endpoint for a supported chain', async () => {
    const provider = makeProviderOnChain(8453)

    expect((await provider.getRpcProvider()).connection.url).toBe('https://mainnet.base.org')
  })

  it('prefers a caller-supplied endpoint over the built-in one', async () => {
    const provider = makeProviderOnChain(8453, { 8453: 'https://base.example' })

    expect((await provider.getRpcProvider()).connection.url).toBe('https://base.example')
  })

  it('throws instead of silently falling back to localhost on an unconfigured chain', async () => {
    // ethers' StaticJsonRpcProvider defaults to http://localhost:8545 when
    // handed `undefined`, which surfaces much later as an opaque network error.
    const provider = makeProviderOnChain(1234567)

    await expect(provider.getRpcProvider()).rejects.toThrow(/No RPC URL configured for chain 1234567/)
  })
})

describe('wallet method prerequisites', () => {
  function setup() {
    const storage = makeStorage()
    const { get } = storage
    vi.mocked(get).mockImplementation(async (key) =>
      key === 'openfort.account'
        ? JSON.stringify({ id: 'acc', chainId: 1, address: '0xabc', accountType: 'Externally Owned Account' })
        : null
    )
    const ensureSigner = vi.fn(async () => ({}) as any)
    const validateAndRefreshSession = vi.fn()
    const provider = new EvmProvider({
      storage,
      backendApiClients: {} as any,
      openfortEventEmitter: new TypedEventEmitter<any>(),
      ensureSigner,
      validateAndRefreshSession,
    })
    return { provider, storage, ensureSigner, validateAndRefreshSession }
  }

  it.each([
    'wallet_getCallsStatus',
    'wallet_getCapabilities',
    'wallet_grantPermissions',
    'wallet_sendCalls',
  ])('rejects %s on EOA before missing auth', async (method) => {
    const { provider, validateAndRefreshSession } = setup()
    await expect(provider.request({ method })).rejects.toMatchObject({ code: 4200 })
    expect(validateAndRefreshSession).not.toHaveBeenCalled()
  })

  it('checks auth before rejecting an unsupported raw sync transaction', async () => {
    const { provider } = setup()
    await expect(provider.request({ method: 'eth_sendRawTransactionSync' })).rejects.toMatchObject({ code: 4100 })
  })

  it.each([
    'eth_estimateGas',
    'wallet_getAssets',
  ])('rejects unauthenticated %s without loading a signer', async (method) => {
    const { provider, ensureSigner } = setup()
    await expect(provider.request({ method })).rejects.toMatchObject({ code: 4100 })
    expect(ensureSigner).not.toHaveBeenCalled()
  })

  it('adds an existing chain without changing networks', async () => {
    const { provider, ensureSigner } = setup()
    vi.spyOn(provider, 'getRpcProvider').mockResolvedValue({ detectNetwork: async () => ({ chainId: 1 }) } as any)
    await expect(
      provider.request({
        method: 'wallet_addEthereumChain',
        params: [
          {
            chainId: '0x1',
            chainName: 'Ethereum',
            nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
          },
        ],
      })
    ).resolves.toBe(false)
    expect(ensureSigner).not.toHaveBeenCalled()
  })

  it('reports malformed gas estimation calls as transaction rejections', async () => {
    const { provider, storage } = setup()
    vi.mocked(storage.get).mockResolvedValue(JSON.stringify({ type: 'session', userId: 'player', id: 'acc' }))
    await expect(provider.request({ method: 'eth_estimateGas', params: [null] })).rejects.toMatchObject({
      code: -32003,
    })
  })

  it('sends an EOA transaction through the current RPC after signing the digest', async () => {
    const { provider, storage, ensureSigner, validateAndRefreshSession } = setup()
    vi.mocked(storage.get).mockResolvedValue(
      JSON.stringify({
        type: 'session',
        userId: 'player',
        id: 'acc',
        chainId: 1,
        address: '0xabc',
        accountType: 'Externally Owned Account',
      })
    )
    const sign = vi.fn().mockResolvedValue(`0x${'11'.repeat(32)}${'22'.repeat(32)}1b`)
    ensureSigner.mockResolvedValue({ sign })
    const send = vi.fn().mockResolvedValue('0xreceipt')
    vi.spyOn(provider, 'getRpcProvider').mockResolvedValue({ detectNetwork: async () => ({ chainId: 1 }), send } as any)
    await expect(
      provider.request({
        method: 'eth_sendTransaction',
        params: [
          {
            type: '0x2',
            nonce: '0x1',
            gas: '0x5208',
            maxFeePerGas: '0x10',
            maxPriorityFeePerGas: '0x2',
            to: `0x${'11'.repeat(20)}`,
          },
        ],
      })
    ).resolves.toBe('0xreceipt')
    expect(send).toHaveBeenCalledWith('eth_sendRawTransaction', [expect.stringMatching(/^0x02/)])
    expect(sign).toHaveBeenCalledWith(expect.stringMatching(/^0x[0-9a-f]{64}$/), false, false)
    expect(validateAndRefreshSession).toHaveBeenCalledOnce()
  })
})
