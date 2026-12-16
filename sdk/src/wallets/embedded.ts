import type { BackendApiClients } from '@openfort/openapi-clients'
import type { AccountV2Response } from '@openfort/openapi-clients/dist/backend'
import { Account, embeddedAccount } from '../core/configuration/account'
import { Authentication, authHeaders } from '../core/configuration/authentication'
import { OPENFORT_AUTH_ERROR_CODES } from '../core/errors/authErrorCodes'
import { SessionError } from '../core/errors/openfortError'
import { withApiError } from '../core/errors/withApiError'
import type { IPasskeyHandler } from '../core/passkey'
import { PasskeyHandler } from '../core/passkey'
import { type IStorage, StorageKeys } from '../storage/istorage'
import {
  AccountTypeEnum,
  type OpenfortEventMap,
  OpenfortEvents,
  type PasskeyInfo,
  type RecoveryMethod,
} from '../types/types'
import { debugLog } from '../utils/debug'
import type TypedEventEmitter from '../utils/typedEventEmitter'
import type {
  IframeManager,
  SignerConfigureRequest,
  SignerCreateRequest,
  SignerImportRequest,
  SignerRecoverRequest,
} from './iframeManager'
import type { Signer } from './isigner'
import type { PasskeyDetails } from './types'

export class EmbeddedSigner implements Signer {
  constructor(
    private readonly iframeManager: IframeManager,
    private readonly storage: IStorage,
    private readonly backendApiClients: BackendApiClients,
    private readonly passkeyHandler: IPasskeyHandler,
    private eventEmitter: TypedEventEmitter<OpenfortEventMap>
  ) {}

  private async createPasskey(player: string): Promise<PasskeyDetails> {
    const passkey = await this.passkeyHandler.createPasskey({
      id: PasskeyHandler.randomPasskeyName(),
      seed: player,
    })
    return {
      id: passkey.id,
      key: passkey.key,
    }
  }

  private async authentication() {
    const auth = await Authentication.fromStorage(this.storage)
    if (!auth) throw new SessionError(OPENFORT_AUTH_ERROR_CODES.NOT_LOGGED_IN, 'No access token found')
    const { publishableKey } = this.iframeManager.sdkConfiguration.baseConfiguration
    return { userId: auth.userId, headers: authHeaders(auth, publishableKey) }
  }

  private async saveAccount(
    id: string,
    context: string,
    headers?: ReturnType<typeof authHeaders>,
    listed?: AccountV2Response
  ): Promise<Account> {
    const requestHeaders = headers ?? (await this.authentication()).headers
    return withApiError(
      async () => {
        const data =
          listed?.id === id
            ? listed
            : (await this.backendApiClients.accountsV2Api.getAccountV2({ id }, { headers: requestHeaders })).data
        const account = new Account(embeddedAccount(data))
        account.save(this.storage)
        this.eventEmitter.emit(OpenfortEvents.ON_SWITCH_ACCOUNT, account.address)
        return account
      },
      { context }
    )
  }

  async configure({
    chainId,
    accountType,
    chainType,
    entropy,
    getPasskeyKeyFn,
  }: SignerConfigureRequest): Promise<Account> {
    const auth = await this.authentication()
    const stored = await Account.fromStorage(this.storage)
    const accounts = stored
      ? []
      : (
          await this.backendApiClients.accountsV2Api.getAccountsV2(
            { accountType, chainType },
            { headers: auth.headers }
          )
        ).data.data
    const matching = accounts.find((account) => account.chainId === chainId)
    // All accounts share the same owner. Recover it before switching to a new chain.
    const existing = stored ?? matching ?? accounts[0]
    const recovery = entropy && {
      ...(entropy.recoveryPassword && { recoveryPassword: entropy.recoveryPassword }),
      ...(entropy.encryptionSession && { encryptionSession: entropy.encryptionSession }),
    }

    if (!existing) {
      const passkey = entropy?.passkey && (await this.createPasskey(auth.userId))
      const created = await this.iframeManager.create({
        chainId,
        accountType,
        chainType,
        ...(recovery && { entropy: { ...recovery, ...(passkey && { passkey }) } }),
      })
      return this.saveAccount(created.account, 'configure', auth.headers)
    }

    const details = existing.recoveryMethodDetails
    const passkey = recovery &&
      existing.recoveryMethod === 'passkey' && {
        id: details?.passkeyId,
        env: details?.passkeyEnv,
        key: await getPasskeyKeyFn(details?.passkeyId ?? ''),
      }
    const recovered = await this.iframeManager.recover({
      account: existing.id,
      ...(recovery && { entropy: { ...recovery, ...(passkey && { passkey }) } }),
    })
    const id = stored || matching ? recovered.account : (await this.iframeManager.switchChain(chainId!)).account!
    return this.saveAccount(id, 'configure', auth.headers, matching)
  }

  async sign(
    message: Uint8Array | string,
    requireArrayify?: boolean,
    requireHash?: boolean,
    chainType?: string
  ): Promise<string> {
    // No ON_SIGNED_MESSAGE here: this is the chokepoint for ALL signing —
    // transactions, user operations, session keys and delegations included —
    // so the event is emitted by the message/typed-data call sites instead.
    return this.iframeManager.sign(message, requireArrayify, requireHash, chainType)
  }

  async export(): Promise<string> {
    return this.iframeManager.export()
  }

  async switchChain({ chainId }: { chainId: number }): Promise<void> {
    const acc = await Account.fromStorage(this.storage)
    if (acc?.accountType === AccountTypeEnum.EOA) {
      new Account({ ...acc!, chainId }).save(this.storage)
    } else {
      const resp = await this.iframeManager.switchChain(chainId)
      new Account({ ...acc!, id: resp.account!, chainId }).save(this.storage)
    }
  }

  async create(params: SignerCreateRequest): Promise<Account> {
    const { account } = await this.iframeManager.create(params)
    return this.saveAccount(account, 'create')
  }

  async import(params: SignerImportRequest): Promise<Account> {
    const { account } = await this.iframeManager.import(params)
    return this.saveAccount(account, 'import')
  }

  async recover(params: SignerRecoverRequest): Promise<Account> {
    const { account } = await this.iframeManager.recover(params)
    return this.saveAccount(account, 'recover')
  }

  async setRecoveryMethod({
    recoveryMethod,
    recoveryPassword,
    encryptionSession,
    passkeyInfo,
  }: {
    recoveryMethod: RecoveryMethod
    recoveryPassword?: string
    encryptionSession?: string
    passkeyInfo?: PasskeyInfo
  }): Promise<void> {
    await this.iframeManager.setRecoveryMethod(
      recoveryMethod,
      recoveryPassword,
      encryptionSession,
      passkeyInfo?.passkeyKey,
      passkeyInfo?.passkeyId
    )
  }

  async disconnect(): Promise<void> {
    try {
      // A frozen iframe must not prevent local cleanup.
      await this.iframeManager.disconnect()
    } catch (error) {
      debugLog('EmbeddedSigner.disconnect: iframe logout failed, continuing local cleanup:', error)
    }
    this.storage.remove(StorageKeys.ACCOUNT)
  }
}
