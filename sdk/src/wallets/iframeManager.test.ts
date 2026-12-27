import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeStorage } from '../__tests__/fixtures/storage'
import type { IStorage } from '../storage/istorage'
import { AccountTypeEnum, ChainTypeEnum } from '../types/types'
import {
  IframeConnectionDestroyedError,
  IframeHandshakeTimeoutError,
  IframeManager,
  IframeRpcTimeoutError,
  IframeSignEmptyResponseError,
  IframeSignTimeoutError,
  SessionEndedBeforeSetupError,
} from './iframeManager'

// Mock the browserMessenger barrel so we can drive `connect()` from tests
// without invoking the real penpal handshake.
vi.mock('./messaging/browserMessenger', () => ({
  connect: vi.fn(),
  WindowMessenger: class {},
  CallOptions: class {
    timeout?: number
    constructor(options?: { timeout?: number }) {
      this.timeout = options?.timeout
    }
  },
  PenpalError: class extends Error {
    public code: string
    constructor(code: string, message: string) {
      super(message)
      this.code = code
    }
  },
}))

// `iframeManager.ts` also imports `ReactNativeMessenger` from `./messaging`
// to test the `instanceof` branch in `onMessage()`. We don't exercise that
// branch in this file, but we have to provide a non-throwing stub so the
// barrel import resolves cleanly under the mocked `browserMessenger`.
vi.mock('./messaging', () => ({
  ReactNativeMessenger: class {},
}))

// Silence Sentry calls; if they fire and pull in real transports, the test
// envs without a DOM will choke.
vi.mock('../core/errors/sentry', () => ({
  sentry: {
    captureException: vi.fn(),
  },
}))

import { connect, PenpalError } from './messaging/browserMessenger'

type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason?: unknown) => void
}

function defer<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function makeMessenger() {
  return {
    initialize: vi.fn(),
    sendMessage: vi.fn(),
    addMessageHandler: vi.fn(),
    removeMessageHandler: vi.fn(),
    destroy: vi.fn(),
  }
}

function makeConfig() {
  // The teardown / isDestroyed flow doesn't touch shield, storage, or any
  // backend URL — a stub configuration is enough.
  return {
    baseConfiguration: { publishableKey: 'pk_test_xyz' },
    shieldConfiguration: { shieldPublishableKey: 'shield_test_xyz' },
    backendUrl: 'https://api.test',
    shieldUrl: 'https://shield.test',
    nativeAppIdentifier: undefined,
  } as any
}

// `sign()` calls `configuration()`, which reads an Authentication
// out of storage and throws `SessionError` if none is present. The sign-path
// tests need a connected, authenticated manager, so return a valid session
// authentication for any `get`.
function makeAuthedStorage(): IStorage {
  return {
    get: vi.fn().mockResolvedValue(JSON.stringify({ type: 'session', token: 'tok_test', userId: 'user_test' })),
    save: vi.fn(),
    remove: vi.fn(),
    flush: vi.fn(),
  } as any
}

// Drive `connect()` to resolve immediately to `remote`, then return a fully
// initialized manager. Mirrors the production handshake without penpal.
async function makeConnectedManager(remote: unknown) {
  vi.mocked(connect).mockReturnValue({
    promise: Promise.resolve(remote),
    destroy: vi.fn(),
  } as any)
  const manager = new IframeManager(makeConfig(), makeAuthedStorage(), makeMessenger() as any)
  await manager.initialize()
  return manager
}

// Like makeConnectedManager, but also exposes the connection's destroy spy so
// tests can assert the manager tears the connection down on RPC timeout.
async function makeConnectedManagerWithDestroy(remote: unknown) {
  const connectionDestroy = vi.fn()
  vi.mocked(connect).mockReturnValue({
    promise: Promise.resolve(remote),
    destroy: connectionDestroy,
  } as any)
  const manager = new IframeManager(makeConfig(), makeAuthedStorage(), makeMessenger() as any)
  await manager.initialize()
  return { manager, connectionDestroy }
}

// Penpal's METHOD_CALL_TIMEOUT error code — what connectRemoteProxy rejects
// with when a per-call timeout fires. sign() maps it to IframeSignTimeoutError.
const METHOD_CALL_TIMEOUT = 'METHOD_CALL_TIMEOUT'

describe('IframeManager destroy/initialize race (OPENFORT-JS-HD)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('refuses to resurrect after destroy() is called BEFORE initialize()', async () => {
    const manager = new IframeManager(makeConfig(), makeStorage(), makeMessenger() as any)

    manager.destroy()

    await expect(manager.initialize()).rejects.toBeInstanceOf(SessionEndedBeforeSetupError)
    expect(manager.isLoaded()).toBe(false)
    // connect() must not have run at all — there's no live handshake to abort
    expect(connect).not.toHaveBeenCalled()
  })

  it('rejects in-flight initialize() with SessionEndedBeforeSetupError when destroy() races the handshake, without leaking the "configure your origin" copy', async () => {
    const handshake = defer<any>()
    const connectionDestroy = vi.fn()
    vi.mocked(connect).mockReturnValue({
      promise: handshake.promise,
      destroy: connectionDestroy,
    } as any)

    const manager = new IframeManager(makeConfig(), makeStorage(), makeMessenger() as any)

    const initPromise = manager.initialize()

    // Tear down while the handshake is still pending — this is the production
    // race: a React Native component unmounts mid-handshake.
    manager.destroy()

    // Resolve the (now-orphaned) handshake to drive the post-await checkpoint.
    handshake.resolve({} as any)

    let caught: unknown
    try {
      await initPromise
    } catch (e) {
      caught = e
    }

    expect(caught).toBeInstanceOf(SessionEndedBeforeSetupError)
    const message = (caught as Error).message
    expect(message).not.toMatch(/configure your origin/i)
    expect(message).not.toMatch(/Failed to establish iFrame connection/i)
    expect(message).toMatch(/Wallet session ended before setup completed/i)
    // The cancelled connection must still have been torn down by destroy()
    expect(connectionDestroy).toHaveBeenCalledTimes(1)
  })

  it('destroy() is idempotent — calling it twice does not throw and does not double-tear-down', async () => {
    const handshake = defer<any>()
    const connectionDestroy = vi.fn()
    vi.mocked(connect).mockReturnValue({
      promise: handshake.promise,
      destroy: connectionDestroy,
    } as any)

    const manager = new IframeManager(makeConfig(), makeStorage(), makeMessenger() as any)

    const initPromise = manager.initialize()
    // Let the synchronous part of doInitialize run (connect is called sync).
    await Promise.resolve()

    expect(() => manager.destroy()).not.toThrow()
    expect(() => manager.destroy()).not.toThrow()
    expect(() => manager.destroy()).not.toThrow()

    handshake.resolve({} as any)
    await initPromise.catch(() => {})

    // Single destroy on the underlying connection regardless of how many
    // times destroy() was called on the manager.
    expect(connectionDestroy).toHaveBeenCalledTimes(1)
    expect(manager.isLoaded()).toBe(false)
  })

  it('swallows errors thrown by connection.destroy() during teardown', async () => {
    const handshake = defer<any>()
    const connectionDestroy = vi.fn(() => {
      throw new TypeError("Cannot read property 'isInitialized' of undefined")
    })
    vi.mocked(connect).mockReturnValue({
      promise: handshake.promise,
      destroy: connectionDestroy,
    } as any)

    const manager = new IframeManager(makeConfig(), makeStorage(), makeMessenger() as any)

    const initPromise = manager.initialize()
    await Promise.resolve()

    // The whole point of OPENFORT-JS-HD: connection.destroy() throws.
    // The consumer must not see that TypeError surface from destroy().
    expect(() => manager.destroy()).not.toThrow()
    expect(connectionDestroy).toHaveBeenCalledTimes(1)

    // The in-flight init still resolves to the teardown error (not the
    // TypeError that connection.destroy threw).
    handshake.resolve({} as any)
    await expect(initPromise).rejects.toBeInstanceOf(SessionEndedBeforeSetupError)
  })

  it('normal init -> destroy lifecycle leaves the manager in an unloaded state with no errors', async () => {
    const handshake = defer<any>()
    const connectionDestroy = vi.fn()
    vi.mocked(connect).mockReturnValue({
      promise: handshake.promise,
      destroy: connectionDestroy,
    } as any)

    const manager = new IframeManager(makeConfig(), makeStorage(), makeMessenger() as any)

    const initPromise = manager.initialize()
    // Resolve the handshake successfully — manager finishes initializing.
    handshake.resolve({ sign: vi.fn() } as any)
    await initPromise

    expect(manager.isLoaded()).toBe(true)

    manager.destroy()

    expect(manager.isLoaded()).toBe(false)
    expect(connectionDestroy).toHaveBeenCalledTimes(1)

    // A re-init after destroy must surface the teardown error, not silently
    // re-establish a connection on a manager the consumer thought was dead.
    await expect(manager.initialize()).rejects.toBeInstanceOf(SessionEndedBeforeSetupError)
  })
})

describe('IframeManager handshake-timeout discriminator (OPENFORT-JS-D0)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  async function initWithRejection(reason: unknown): Promise<unknown> {
    vi.mocked(connect).mockReturnValue({
      promise: Promise.reject(reason),
      destroy: vi.fn(),
    } as any)
    const manager = new IframeManager(makeConfig(), makeStorage(), makeMessenger() as any)
    try {
      await manager.initialize()
      return undefined
    } catch (e) {
      return e
    }
  }

  it('maps a penpal CONNECTION_TIMEOUT to IframeHandshakeTimeoutError without the "configure your origin" copy', async () => {
    const penpalError = new PenpalError('CONNECTION_TIMEOUT', 'Connection timed out after 10000ms')

    const caught = await initWithRejection(penpalError)

    expect(caught).toBeInstanceOf(IframeHandshakeTimeoutError)
    const message = (caught as Error).message
    expect(message).toMatch(/within 10000ms/i)
    expect(message).not.toMatch(/configure your origin/i)
    // The original PenpalError is preserved for programmatic routing.
    expect((caught as { cause?: unknown }).cause).toBe(penpalError)
  })

  it('keeps the "configure your origin" hint for non-timeout handshake failures', async () => {
    const penpalError = new PenpalError('CONNECTION_DESTROYED', 'connection destroyed')

    const caught = await initWithRejection(penpalError)

    expect(caught).not.toBeInstanceOf(IframeHandshakeTimeoutError)
    expect((caught as Error).message).toMatch(/configure your origin/i)
  })
})

describe('IframeManager.sign timeout and empty-signature guard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('returns the signature when the iframe responds in time', async () => {
    const remote = { sign: vi.fn().mockResolvedValue({ signature: '0xsig', version: '1' }) }
    const manager = await makeConnectedManager(remote)

    await expect(manager.sign('0xdeadbeef')).resolves.toBe('0xsig')
    expect(remote.sign).toHaveBeenCalledTimes(1)
  })

  it('passes a per-call timeout to penpal so the RPC is bounded', async () => {
    const remote = { sign: vi.fn().mockResolvedValue({ signature: '0xsig', version: '1' }) }
    const manager = await makeConnectedManager(remote)

    await manager.sign('0xdeadbeef')

    // sign() must hand penpal a CallOptions with the 90s timeout — that is what
    // bounds the otherwise-unbounded RPC (the timer itself lives in penpal).
    const options = remote.sign.mock.calls[0]?.[1]
    expect(options?.timeout).toBe(90_000)
  })

  it('maps a penpal METHOD_CALL_TIMEOUT to IframeSignTimeoutError', async () => {
    // The production hang: a dismissed passkey prompt or frozen iframe leaves
    // the RPC pending until penpal's per-call timeout fires and rejects with
    // METHOD_CALL_TIMEOUT.
    const remote = {
      sign: vi.fn().mockRejectedValue(new PenpalError(METHOD_CALL_TIMEOUT, 'timed out after 90000ms')),
    }
    const manager = await makeConnectedManager(remote)

    await expect(manager.sign('0xdeadbeef')).rejects.toBeInstanceOf(IframeSignTimeoutError)
  })

  it('rethrows non-timeout penpal errors as-is without poisoning the manager', async () => {
    // CONNECTION_DESTROYED is mapped to a typed error elsewhere; use a code
    // rpc has no mapping for to prove the pass-through.
    const remote = {
      sign: vi.fn().mockRejectedValue(new PenpalError('TRANSMISSION_FAILED', 'send failed')),
    }
    const manager = await makeConnectedManager(remote)

    await expect(manager.sign('0xdeadbeef')).rejects.toBeInstanceOf(PenpalError)
    expect(manager.hasFailed).toBe(false)
  })

  it('throws IframeSignEmptyResponseError when the iframe returns an empty signature', async () => {
    const remote = { sign: vi.fn().mockResolvedValue({ signature: '', version: '1' }) }
    const manager = await makeConnectedManager(remote)

    await expect(manager.sign('0xdeadbeef')).rejects.toBeInstanceOf(IframeSignEmptyResponseError)
  })

  it('throws IframeSignEmptyResponseError when the signature field is missing entirely', async () => {
    const remote = { sign: vi.fn().mockResolvedValue({ version: '1' }) }
    const manager = await makeConnectedManager(remote)

    await expect(manager.sign('0xdeadbeef')).rejects.toBeInstanceOf(IframeSignEmptyResponseError)
  })

  it('rejects with SessionEndedBeforeSetupError and never issues the RPC when destroy() lands before sign()', async () => {
    const remote = { sign: vi.fn().mockResolvedValue({ signature: '0xsig', version: '1' }) }
    const manager = await makeConnectedManager(remote)

    // Consumer tears the manager down after it was initialized — the next
    // sign() must observe the teardown checkpoint, not sign against a dead
    // connection.
    manager.destroy()

    await expect(manager.sign('0xdeadbeef')).rejects.toBeInstanceOf(SessionEndedBeforeSetupError)
    expect(remote.sign).not.toHaveBeenCalled()
  })

  it('marks the manager failed on timeout so the parent rebuilds a fresh iframe on retry', async () => {
    const remote = {
      sign: vi.fn().mockRejectedValue(new PenpalError(METHOD_CALL_TIMEOUT, 'timed out after 90000ms')),
    }
    const manager = await makeConnectedManager(remote)
    expect(manager.hasFailed).toBe(false)

    await expect(manager.sign('0xdeadbeef')).rejects.toBeInstanceOf(IframeSignTimeoutError)

    // A frozen iframe must poison the manager — otherwise the next sign() reuses
    // the dead connection and hangs another full window.
    expect(manager.hasFailed).toBe(true)
  })

  it('hits the post-await checkpoint when destroy() lands during configuration', async () => {
    // Drives the genuine race the line-662 assertAlive() targets: the manager
    // is already initialized (so ensureConnection short-circuits to a live
    // remote), then destroy() lands while configuration awaits
    // storage — the RPC must never fire.
    const remote = { sign: vi.fn().mockResolvedValue({ signature: '0xsig', version: '1' }) }
    const authJson = JSON.stringify({ type: 'session', token: 'tok_test', userId: 'user_test' })
    const gate = defer<void>()
    let signPhase = false
    const storage = {
      get: vi.fn().mockImplementation(async () => {
        if (signPhase) {
          await gate.promise
        }
        return authJson
      }),
      save: vi.fn(),
      remove: vi.fn(),
      flush: vi.fn(),
    } as any

    vi.mocked(connect).mockReturnValue({ promise: Promise.resolve(remote), destroy: vi.fn() } as any)
    const manager = new IframeManager(makeConfig(), storage, makeMessenger() as any)
    await manager.initialize()

    signPhase = true
    const signPromise = manager.sign('0xdeadbeef')
    const assertion = expect(signPromise).rejects.toBeInstanceOf(SessionEndedBeforeSetupError)

    // Let sign() reach the blocked storage.get inside configuration,
    // then tear the manager down before the checkpoint runs.
    await new Promise((resolve) => setTimeout(resolve, 0))
    manager.destroy()
    gate.resolve()

    await assertion
    expect(remote.sign).not.toHaveBeenCalled()
  })
})

describe('IframeManager per-call RPC timeouts', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  // Every remote RPC must hand penpal a CallOptions timeout — an unbounded
  // RPC against a frozen/reloaded iframe hangs forever. Each case lists the
  // method, its expected budget, a stub success response, and an invoker.
  const cases: {
    method: string
    timeout: number
    response: Record<string, unknown>
    invoke: (manager: IframeManager) => Promise<unknown>
  }[] = [
    {
      method: 'create',
      timeout: 120_000,
      response: { version: '1', account: 'acc_1', deviceID: 'dev_1', address: '0xabc' },
      invoke: (m) => m.create({ accountType: 'smart' as any, chainType: 'EVM' as any }),
    },
    {
      method: 'import',
      timeout: 120_000,
      response: { version: '1', account: 'acc_1', deviceID: 'dev_1', address: '0xabc' },
      invoke: (m) => m.import({ privateKey: '0x01', accountType: 'smart' as any, chainType: 'EVM' as any }),
    },
    {
      method: 'recover',
      timeout: 120_000,
      response: { version: '1', account: 'acc_1', deviceID: 'dev_1', address: '0xabc' },
      invoke: (m) => m.recover({ account: 'acc_1' }),
    },
    {
      // Mutation budget: the child-side switchChain creates a new smart
      // account and persists it — not a lookup (see RECOVERY_RPC_TIMEOUT_MS).
      method: 'switchChain',
      timeout: 120_000,
      response: { version: '1', deviceID: 'dev_1', chainId: 137 },
      invoke: (m) => m.switchChain(137),
    },
    {
      method: 'export',
      timeout: 120_000,
      response: { version: '1', key: '0xkey' },
      invoke: (m) => m.export(),
    },
    {
      method: 'setRecoveryMethod',
      timeout: 120_000,
      response: { version: '1' },
      invoke: (m) => m.setRecoveryMethod('password' as any, 'pw'),
    },
    {
      method: 'getCurrentDevice',
      timeout: 30_000,
      response: { version: '1', deviceID: 'dev_1' },
      invoke: (m) => m.getCurrentDevice('player_1'),
    },
    {
      method: 'logout',
      timeout: 10_000,
      response: {},
      invoke: (m) => m.disconnect(),
    },
  ]

  for (const { method, timeout, response, invoke } of cases) {
    it(`bounds ${method}() with a ${timeout}ms per-call timeout`, async () => {
      const remoteMethod = vi.fn().mockResolvedValue(response)
      const remote = { [method]: remoteMethod }
      const manager = await makeConnectedManager(remote)

      await invoke(manager)

      expect(remoteMethod).toHaveBeenCalledTimes(1)
      const options = remoteMethod.mock.calls[0]?.at(-1)
      expect(options?.timeout).toBe(timeout)
    })

    it(`maps a ${method}() METHOD_CALL_TIMEOUT to IframeRpcTimeoutError, poisons the manager, and tears down the connection`, async () => {
      const remoteMethod = vi
        .fn()
        .mockRejectedValue(new PenpalError(METHOD_CALL_TIMEOUT, `timed out after ${timeout}ms`))
      const remote = { [method]: remoteMethod }
      const { manager, connectionDestroy } = await makeConnectedManagerWithDestroy(remote)

      await expect(invoke(manager)).rejects.toBeInstanceOf(IframeRpcTimeoutError)

      // A frozen iframe must poison the manager so the parent rebuilds a fresh
      // iframe + messenger on the next operation…
      expect(manager.hasFailed).toBe(true)
      // …and the dead connection must be destroyed so concurrent in-flight
      // RPCs reject immediately instead of hanging out their own windows.
      expect(connectionDestroy).toHaveBeenCalledTimes(1)
      expect(manager.isLoaded()).toBe(false)
    })
  }

  it('sign() timeout still surfaces the sign-specific error (which is an IframeRpcTimeoutError)', async () => {
    const remote = {
      sign: vi.fn().mockRejectedValue(new PenpalError(METHOD_CALL_TIMEOUT, 'timed out after 90000ms')),
    }
    const { manager, connectionDestroy } = await makeConnectedManagerWithDestroy(remote)

    const caught = await manager.sign('0xdeadbeef').catch((e) => e)

    expect(caught).toBeInstanceOf(IframeSignTimeoutError)
    expect(caught).toBeInstanceOf(IframeRpcTimeoutError)
    expect(manager.hasFailed).toBe(true)
    expect(connectionDestroy).toHaveBeenCalledTimes(1)
  })

  it('maps CONNECTION_DESTROYED to a typed error and marks the manager for rebuild', async () => {
    const remote = {
      switchChain: vi.fn().mockRejectedValue(new PenpalError('CONNECTION_DESTROYED', 'connection destroyed')),
    }
    const { manager, connectionDestroy } = await makeConnectedManagerWithDestroy(remote)

    // A raw PenpalError is not part of the SDK's public error surface —
    // consumers can't instanceof-check it.
    await expect(manager.switchChain(1)).rejects.toBeInstanceOf(IframeConnectionDestroyedError)
    // hasFailed must be set: for locally-initiated teardown it is a no-op
    // (the initiator already set it), but a REMOTE-initiated destroy has no
    // other path that marks the manager — without this it would stay
    // isLoaded()-but-dead, failing every operation until logout.
    expect(manager.hasFailed).toBe(true)
    // Teardown itself belongs to whoever destroyed the connection.
    expect(connectionDestroy).not.toHaveBeenCalled()
  })

  it('other non-timeout RPC failures pass through untouched and do not poison the manager', async () => {
    const remote = {
      switchChain: vi.fn().mockRejectedValue(new PenpalError('TRANSMISSION_FAILED', 'send failed')),
    }
    const { manager, connectionDestroy } = await makeConnectedManagerWithDestroy(remote)

    await expect(manager.switchChain(1)).rejects.toBeInstanceOf(PenpalError)
    expect(manager.hasFailed).toBe(false)
    expect(connectionDestroy).not.toHaveBeenCalled()
  })

  it('sign timeout carries the sign-specific copy in BOTH message and error_description', async () => {
    // error_description is the field OpenfortError's docs tell consumers to
    // display — it must not diverge from message (it did when the subclass
    // patched this.message after super()).
    const remote = {
      sign: vi.fn().mockRejectedValue(new PenpalError(METHOD_CALL_TIMEOUT, 'timed out after 90000ms')),
    }
    const { manager } = await makeConnectedManagerWithDestroy(remote)

    const caught = await manager.sign('0xdeadbeef').catch((e) => e)

    expect(caught).toBeInstanceOf(IframeSignTimeoutError)
    expect(caught.message).toMatch(/signing prompt may have been dismissed/i)
    expect(caught.error_description).toBe(caught.message)
  })
})

describe('IframeManager error handling account clearing', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  // Drives the error mapping through a real RPC: the remote resolves with an
  // iframe error-response payload ({ error: ... }), which sign() routes
  // through the error mapping.
  async function signWithErrorResponse(errorValue: string) {
    const remote = { sign: vi.fn().mockResolvedValue({ uuid: 'u', error: errorValue }) }
    const storage = makeAuthedStorage()
    vi.mocked(connect).mockReturnValue({ promise: Promise.resolve(remote), destroy: vi.fn() } as any)
    const manager = new IframeManager(makeConfig(), storage, makeMessenger() as any)
    await manager.initialize()
    const caught = await manager.sign('0xdeadbeef').catch((e) => e)
    return { caught, storage }
  }

  it('clears the stored account on an unknown iframe error', async () => {
    // Self-heal: an account the child keeps rejecting with an unrecognized
    // error string must not stay READY and fail every operation until logout.
    const { caught, storage } = await signWithErrorResponse('Error: something went wrong')

    expect((caught as Error).message).toMatch(/Unknown error/i)
    expect(storage.remove).toHaveBeenCalledWith('openfort.account')
  })

  it('clears the stored account on an explicit not-configured signal', async () => {
    const { caught, storage } = await signWithErrorResponse('not-configured-error')

    expect((caught as Error).message).toMatch(/not configured/i)
    expect(storage.remove).toHaveBeenCalledWith('openfort.account')
  })
})

describe('IframeManager connection-lost notifications', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  function makeManagerWithCallback(remotePromise: Promise<unknown>) {
    const onConnectionLost = vi.fn()
    vi.mocked(connect).mockReturnValue({ promise: remotePromise, destroy: vi.fn() } as any)
    const manager = new IframeManager(makeConfig(), makeAuthedStorage(), makeMessenger() as any, {
      onConnectionLost,
    })
    return { manager, onConnectionLost }
  }

  it('notifies rpc-timeout when a per-call timeout poisons the manager', async () => {
    const remote = {
      sign: vi.fn().mockRejectedValue(new PenpalError(METHOD_CALL_TIMEOUT, 'timed out after 90000ms')),
    }
    const { manager, onConnectionLost } = makeManagerWithCallback(Promise.resolve(remote))
    await manager.initialize()

    await expect(manager.sign('0xdeadbeef')).rejects.toBeInstanceOf(IframeSignTimeoutError)

    expect(onConnectionLost).toHaveBeenCalledTimes(1)
    expect(onConnectionLost).toHaveBeenCalledWith('rpc-timeout')
  })

  it('notifies handshake-timeout when the penpal handshake times out', async () => {
    const { manager, onConnectionLost } = makeManagerWithCallback(
      Promise.reject(new PenpalError('CONNECTION_TIMEOUT', 'Connection timed out after 10000ms'))
    )

    await expect(manager.initialize()).rejects.toBeInstanceOf(IframeHandshakeTimeoutError)

    expect(onConnectionLost).toHaveBeenCalledTimes(1)
    expect(onConnectionLost).toHaveBeenCalledWith('handshake-timeout')
  })

  it('suppresses the handshake-timeout notification when the caller retries the handshake itself', async () => {
    // createSigner's first attempt passes this flag: a timeout it recovers
    // from transparently must not surface as a connection-lost event.
    const { manager, onConnectionLost } = makeManagerWithCallback(
      Promise.reject(new PenpalError('CONNECTION_TIMEOUT', 'Connection timed out after 10000ms'))
    )

    await expect(manager.initialize({ suppressConnectionLostNotify: true })).rejects.toBeInstanceOf(
      IframeHandshakeTimeoutError
    )

    expect(onConnectionLost).not.toHaveBeenCalled()
  })

  it('does NOT notify when the logout RPC times out (intentional teardown)', async () => {
    // A frozen iframe during logout must still bound the flow (poison +
    // teardown) but must not tell hosts the connection degraded — a host
    // reacting (e.g. reloading a WebView) would race the logout itself.
    const remote = {
      logout: vi.fn().mockRejectedValue(new PenpalError(METHOD_CALL_TIMEOUT, 'timed out after 10000ms')),
    }
    const { manager, onConnectionLost } = makeManagerWithCallback(Promise.resolve(remote))
    await manager.initialize()

    await expect(manager.disconnect()).rejects.toBeInstanceOf(IframeRpcTimeoutError)

    expect(manager.hasFailed).toBe(true)
    expect(onConnectionLost).not.toHaveBeenCalled()
  })

  it('notifies iframe-reloaded when the remote re-handshakes mid-session', async () => {
    const remote = { sign: vi.fn() }
    const { manager, onConnectionLost } = makeManagerWithCallback(Promise.resolve(remote))
    await manager.initialize()

    // connect() was handed an onRemoteReconnect hook — fire it the way
    // shakeHands does when the embed page reloads and re-handshakes.
    const connectOptions = vi.mocked(connect).mock.calls[0]![0] as { onRemoteReconnect?: () => void }
    connectOptions.onRemoteReconnect?.()

    expect(onConnectionLost).toHaveBeenCalledTimes(1)
    expect(onConnectionLost).toHaveBeenCalledWith('iframe-reloaded')
  })

  it('a throwing consumer callback must not change the surfaced error', async () => {
    const remote = {
      sign: vi.fn().mockRejectedValue(new PenpalError(METHOD_CALL_TIMEOUT, 'timed out after 90000ms')),
    }
    const onConnectionLost = vi.fn(() => {
      throw new Error('consumer callback exploded')
    })
    vi.mocked(connect).mockReturnValue({ promise: Promise.resolve(remote), destroy: vi.fn() } as any)
    const manager = new IframeManager(makeConfig(), makeAuthedStorage(), makeMessenger() as any, {
      onConnectionLost,
    })
    await manager.initialize()

    await expect(manager.sign('0xdeadbeef')).rejects.toBeInstanceOf(IframeSignTimeoutError)
    expect(onConnectionLost).toHaveBeenCalledTimes(1)
  })
})

describe('IframeManager remote-notification on teardown', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  // Whether the remote is told about a teardown decides if a React Native
  // WebView child (which cannot be reloaded) stays connectable: a penpal
  // DESTROY makes it remove its message listeners permanently.

  it('destroy() notifies the remote by default (deliberate browser teardown)', async () => {
    const { manager, connectionDestroy } = await makeConnectedManagerWithDestroy({ sign: vi.fn() })

    manager.destroy()

    expect(connectionDestroy).toHaveBeenCalledWith(true)
  })

  it('destroy({ notifyRemote: false }) tears down locally without a DESTROY message', async () => {
    const { manager, connectionDestroy } = await makeConnectedManagerWithDestroy({ sign: vi.fn() })

    manager.destroy({ notifyRemote: false })

    expect(connectionDestroy).toHaveBeenCalledWith(false)
  })

  it('an RPC-timeout teardown never notifies the remote (internal cleanup must keep the child connectable)', async () => {
    const remote = {
      sign: vi.fn().mockRejectedValue(new PenpalError(METHOD_CALL_TIMEOUT, 'timed out after 90000ms')),
    }
    const { manager, connectionDestroy } = await makeConnectedManagerWithDestroy(remote)

    await expect(manager.sign('0xdeadbeef')).rejects.toBeInstanceOf(IframeSignTimeoutError)

    expect(connectionDestroy).toHaveBeenCalledTimes(1)
    expect(connectionDestroy).toHaveBeenCalledWith(false)
  })
})

it('sends the account RPC wire format for cookie sessions without leaking fields across methods', async () => {
  const remote = { create: vi.fn(), recover: vi.fn(), import: vi.fn(), sign: vi.fn() }
  for (const fn of Object.values(remote)) fn.mockResolvedValue({ signature: '0xabc' })
  vi.mocked(connect).mockReturnValue({ promise: Promise.resolve(remote), destroy: vi.fn() } as any)
  const storage = makeAuthedStorage()
  vi.mocked(storage.get).mockResolvedValue(JSON.stringify({ type: 'session', userId: 'player' }))
  const manager = new IframeManager({ ...makeConfig(), cookieSession: true }, storage, makeMessenger() as any)
  const params = { accountType: AccountTypeEnum.EOA, chainType: ChainTypeEnum.EVM }
  await manager.create(params)
  await manager.import({ ...params, privateKey: 'fake', chainId: 1 })
  await manager.recover({ account: 'acc', entropy: { encryptionSession: 'session' } })
  await manager.sign('message')

  const common = {
    uuid: expect.any(String),
    playerID: 'player',
    accessToken: null,
    cookieSession: true,
    recovery: { auth: 'openfort' },
    encryptionSession: null,
    encryptionKey: null,
    passkey: null,
    publishableKey: 'pk_test_xyz',
    shieldAPIKey: 'shield_test_xyz',
    nativeAppIdentifier: null,
    openfortURL: 'https://api.test',
    shieldURL: 'https://shield.test',
    thirdPartyProvider: null,
    thirdPartyTokenType: null,
  }
  expect(remote.create.mock.calls[0]?.[0]).toEqual({ ...common, ...params, action: 'create', chainId: null })
  expect(remote.import.mock.calls[0]?.[0]).toEqual({
    ...common,
    ...params,
    action: 'import',
    chainId: 1,
    privateKey: 'fake',
  })
  expect(remote.recover.mock.calls[0]?.[0]).toEqual({
    ...common,
    action: 'recover',
    account: 'acc',
    encryptionSession: 'session',
    recovery: { auth: 'openfort', encryptionSession: 'session' },
  })
  expect(remote.sign.mock.calls[0]?.[0]).toMatchObject({
    action: 'sign',
    message: 'message',
    requestConfiguration: {
      cookieSession: true,
      token: undefined,
      shieldAuthentication: { auth: 'openfort', token: undefined },
    },
  })
  expect(remote.sign.mock.calls[0]?.[0]).not.toHaveProperty('chainType')

  await manager.sign('message', undefined, undefined, ChainTypeEnum.SVM)
  expect(remote.sign.mock.calls[1]?.[0]).toMatchObject({
    action: 'sign',
    chainType: ChainTypeEnum.SVM,
    message: 'message',
  })
})
