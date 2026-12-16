import { describe, expect, it, vi } from 'vitest'
import { makeStorage } from '../__tests__/fixtures/storage'
import { StorageKeys } from '../storage/istorage'

// Heavy leaf modules EmbeddedSigner pulls in but these tests never exercise.
vi.mock('@openfort/openapi-clients', () => ({
  BackendApiClients: class {},
}))
vi.mock('core/passkey', () => ({
  PasskeyHandler: class {},
}))

import { EmbeddedSigner } from './embedded'

describe('EmbeddedSigner.disconnect', () => {
  it('clears the stored account even when the iframe logout RPC fails', async () => {
    // disconnect() is best-effort cleanup: a frozen iframe's logout timeout
    // (IframeRpcTimeoutError) must neither skip the local account removal nor
    // reject callers that treat disconnect as teardown — revokeSession's
    // no-permissionContext path awaits it with no try/catch of its own.
    const storage = makeStorage()
    const iframeManager = { disconnect: vi.fn().mockRejectedValue(new Error('logout timed out')) }
    const signer = new EmbeddedSigner(iframeManager as any, storage, {} as any, {} as any, {} as any)

    await expect(signer.disconnect()).resolves.toBeUndefined()

    expect(iframeManager.disconnect).toHaveBeenCalledTimes(1)
    expect(storage.remove).toHaveBeenCalledWith(StorageKeys.ACCOUNT)
  })

  it('clears the stored account on a successful iframe logout', async () => {
    const storage = makeStorage()
    const iframeManager = { disconnect: vi.fn().mockResolvedValue(undefined) }
    const signer = new EmbeddedSigner(iframeManager as any, storage, {} as any, {} as any, {} as any)

    await signer.disconnect()

    expect(storage.remove).toHaveBeenCalledWith(StorageKeys.ACCOUNT)
  })
})

describe('EmbeddedSigner.sign', () => {
  it('returns the iframe signature without emitting any event', async () => {
    // sign() is the chokepoint for ALL signing — transactions, user
    // operations, session keys, delegations — so an ON_SIGNED_MESSAGE here
    // would count far more than the messages the event claims to report.
    const eventEmitter = { emit: vi.fn(), on: vi.fn(), off: vi.fn() }
    const iframeManager = { sign: vi.fn().mockResolvedValue('0xsignature') }
    const signer = new EmbeddedSigner(iframeManager as any, makeStorage(), {} as any, {} as any, eventEmitter as any)

    await expect(signer.sign('0xdigest', false, false)).resolves.toBe('0xsignature')

    expect(iframeManager.sign).toHaveBeenCalledWith('0xdigest', false, false, undefined)
    expect(eventEmitter.emit).not.toHaveBeenCalled()
  })
})

describe('EmbeddedSigner.configure', () => {
  it.each([1, 2])('recovers the matching account or switches from the first account for chain %s', async (chainId) => {
    const { SDKConfiguration } = await import('../core/config/config')
    const { AccountTypeEnum, ChainTypeEnum, OpenfortEvents } = await import('../types/types')
    const storage = makeStorage()
    vi.mocked(storage.get).mockImplementation(async (key) =>
      key === StorageKeys.AUTHENTICATION ? JSON.stringify({ type: 'session', userId: 'player' }) : null
    )
    const account = {
      id: 'acc_1',
      address: '0xabc',
      accountType: AccountTypeEnum.SMART_ACCOUNT,
      chainType: ChainTypeEnum.EVM,
      chainId: 1,
      smartAccount: { salt: '123' },
      recoveryMethod: 'project',
    }
    const sdkConfiguration = new SDKConfiguration({ baseConfiguration: { publishableKey: 'pk_test' } })
    const iframe = {
      sdkConfiguration,
      recover: vi.fn().mockResolvedValue({ account: account.id }),
      switchChain: vi.fn().mockResolvedValue({ account: 'acc_2' }),
    }
    const api = {
      getAccountsV2: vi.fn().mockResolvedValue({ data: { data: [account] } }),
      getAccountV2: vi.fn().mockResolvedValue({ data: { ...account, chainId, id: `acc_${chainId}` } }),
    }
    const emit = vi.fn()
    const signer = new EmbeddedSigner(iframe as any, storage, { accountsV2Api: api } as any, {} as any, { emit } as any)
    const result = await signer.configure({
      accountType: account.accountType,
      chainType: account.chainType,
      chainId,
      getPasskeyKeyFn: vi.fn(),
    })
    expect(result).toMatchObject({ id: `acc_${chainId}`, chainId, salt: '123', recoveryMethod: 'automatic' })
    expect(iframe.recover).toHaveBeenCalledWith({ account: 'acc_1' })
    expect(iframe.switchChain).toHaveBeenCalledTimes(chainId === 1 ? 0 : 1)
    expect(api.getAccountV2).toHaveBeenCalledTimes(chainId === 1 ? 0 : 1)
    expect(emit).toHaveBeenCalledWith(OpenfortEvents.ON_SWITCH_ACCOUNT, account.address)
    expect(storage.save).toHaveBeenCalledWith(StorageKeys.ACCOUNT, expect.any(String))
  })
})
