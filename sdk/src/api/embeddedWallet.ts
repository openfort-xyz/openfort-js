import type { SDKConfiguration } from '../core/config/config'
import { SDKContext } from '../core/config/context'
import { Account, embeddedAccount } from '../core/configuration/account'
import { Authentication, authHeaders } from '../core/configuration/authentication'
import { OPENFORT_AUTH_ERROR_CODES } from '../core/errors/authErrorCodes'
import { AuthenticationError, ConfigurationError, SessionError, SignerError } from '../core/errors/openfortError'
import { withApiError } from '../core/errors/withApiError'
import type { IPasskeyHandler } from '../core/passkey'
import { PasskeyHandler } from '../core/passkey'
import { type IStorage, StorageKeys } from '../storage/istorage'
import {
  AccountTypeEnum,
  ChainTypeEnum,
  type EmbeddedAccount,
  type EmbeddedAccountConfigureParams,
  type EmbeddedAccountCreateParams,
  type EmbeddedAccountImportParams,
  type EmbeddedAccountRecoverParams,
  EmbeddedState,
  type EntropyResponse,
  type ListAccountsParams,
  type OpenfortEventMap,
  OpenfortEvents,
  type PasskeyInfo,
  RecoveryMethod,
  type RecoveryMethodDetails,
  type RecoveryParams,
} from '../types/types'
import { debugLog } from '../utils/debug'
import type TypedEventEmitter from '../utils/typedEventEmitter'
import { EmbeddedSigner } from '../wallets/embedded'
import { EvmProvider, type Provider } from '../wallets/evm'
import { announceProvider, openfortProviderInfo } from '../wallets/evm/provider/eip6963'
import type { TypedDataPayload } from '../wallets/evm/types'
import { signMessage } from '../wallets/evm/walletHelpers'
import { IframeHandshakeTimeoutError, IframeManager, type SignerConfigureRequest } from '../wallets/iframeManager'
import { ReactNativeMessenger } from '../wallets/messaging'
import { WindowMessenger } from '../wallets/messaging/browserMessenger'
import type { MessagePoster } from '../wallets/types'

const LOGOUT_FLUSH_HANDSHAKE_DEADLINE_MS = 5_000

type StateWatcher = {
  onChange: (state: EmbeddedState, prevState?: EmbeddedState) => void
  onError?: (error: Error) => void
  pollingInterval?: number
}

// The original five-argument constructor has no configuration argument.
// Instances created by Openfort always receive their own context.
let standaloneConfiguration: SDKConfiguration | undefined

function accountDetails(account: Account): EmbeddedAccount {
  return {
    id: account.id,
    chainId: account.chainId,
    address: account.address,
    ownerAddress: account.ownerAddress,
    chainType: account.chainType,
    accountType: account.accountType,
    implementationType: account.implementationType,
    factoryAddress: account.factoryAddress,
    salt: account.salt,
    createdAt: account.createdAt,
    implementationAddress: account.implementationAddress,
    recoveryMethod: Account.parseRecoveryMethod(account.recoveryMethod),
    recoveryMethodDetails: account.recoveryMethodDetails,
  }
}

export class EmbeddedWalletApi {
  private watchers = new Set<StateWatcher>()
  private stopWatching?: () => void

  private iframeManager: IframeManager | null = null

  private iframeManagerPromise: Promise<IframeManager> | null = null

  private signer: EmbeddedSigner | null = null

  private signerPromise: Promise<EmbeddedSigner> | null = null

  private provider: EvmProvider | null = null

  private messagePoster: MessagePoster | null = null

  private messenger: ReactNativeMessenger | null = null

  constructor(
    private readonly storage: IStorage,
    private readonly validateAndRefreshToken: () => Promise<void>,
    private readonly ensureInitialized: () => Promise<void>,
    private readonly eventEmitter: TypedEventEmitter<OpenfortEventMap>,
    private readonly passkeyHandler: IPasskeyHandler,
    private context?: SDKContext
  ) {
    if (context) standaloneConfiguration = context.configuration
    this.eventEmitter.on(OpenfortEvents.ON_LOGOUT, () => {
      this.handleLogout()
    })
  }

  private get sdk(): SDKContext {
    if (this.context) return this.context
    if (!standaloneConfiguration) throw new ConfigurationError('Configuration not found')
    this.context = new SDKContext(standaloneConfiguration, this.storage, this.eventEmitter)
    return this.context
  }

  private async getIframeManager(): Promise<IframeManager> {
    if (this.iframeManager?.hasFailed) {
      // Drop the stale signer too. An RN WebView cannot reconnect after DESTROY.
      this.iframeManager.destroy({ notifyRemote: false })
      this.messenger?.destroy()
      this.messenger = null
      this.iframeManager = null
      this.signer = null
    }
    if (this.iframeManager) return this.iframeManager
    if (this.iframeManagerPromise) return this.iframeManagerPromise
    this.iframeManagerPromise = this.createIframeManager()
    try {
      this.iframeManager = await this.iframeManagerPromise
      return this.iframeManager
    } catch (error) {
      this.messenger?.destroy()
      this.messenger = null
      throw error
    } finally {
      this.iframeManagerPromise = null
    }
  }

  private async createIframeManager(): Promise<IframeManager> {
    const { configuration } = this.sdk
    let messenger: ReactNativeMessenger | WindowMessenger
    if (this.messagePoster) {
      this.messenger?.destroy()
      this.messenger = new ReactNativeMessenger(this.messagePoster)
      messenger = this.messenger
    } else {
      const iframe = this.createIframe(configuration.iframeUrl)
      messenger = new WindowMessenger({
        remoteWindow: iframe.contentWindow!,
        allowedOrigins: [new URL(configuration.iframeUrl).origin],
      })
    }

    return new IframeManager(configuration, this.storage, messenger, {
      onConnectionLost: (reason) => {
        this.eventEmitter.emit(OpenfortEvents.ON_EMBEDDED_WALLET_CONNECTION_LOST, { reason })
      },
    })
  }

  private async ensureSigner(): Promise<EmbeddedSigner> {
    if (this.iframeManager?.hasFailed) this.signer = null
    if (this.signer) return this.signer
    if (this.signerPromise) return this.signerPromise
    this.signerPromise = this.createSigner()
    try {
      this.signer = await this.signerPromise
      return this.signer
    } finally {
      this.signerPromise = null
    }
  }

  private async createSigner(): Promise<EmbeddedSigner> {
    let manager = await this.getIframeManager()
    try {
      // Only a failed retry should notify the host that the connection was lost.
      await manager.initialize({ suppressConnectionLostNotify: true })
    } catch (error) {
      if (!(error instanceof IframeHandshakeTimeoutError)) throw error
      manager = await this.getIframeManager()
      await manager.initialize()
    }
    return new EmbeddedSigner(manager, this.storage, this.sdk.clients, this.passkeyHandler, this.eventEmitter)
  }

  private createIframe(url: string): HTMLIFrameElement {
    if (typeof document === 'undefined') {
      throw new ConfigurationError(
        'Document is not available. Please provide a message poster for non-browser environments.'
      )
    }

    if (!document.body) {
      // Without this guard, appendChild below throws a bare TypeError that is
      // hard to trace back to "the SDK ran before <body> was parsed".
      throw new ConfigurationError(
        'document.body is not available yet. Initialize the embedded wallet after the document has loaded ' +
          '(e.g. defer SDK initialization or run it from a script at the end of <body>).'
      )
    }

    // Remove any existing iframe
    const existingIframe = document.getElementById('openfort-iframe')
    if (existingIframe) {
      existingIframe.remove()
    }

    const iframe = document.createElement('iframe')
    iframe.style.display = 'none'
    iframe.id = 'openfort-iframe'
    iframe.referrerPolicy = 'strict-origin-when-cross-origin'
    // `allow-same-origin` is required for the embed's own localStorage
    // (device share); `allow-top-navigation` stays withheld so the frame
    // cannot navigate the host page. Popups must escape the sandbox: OAuth
    // and recovery flows open provider pages that need to run unsandboxed.
    // Modals and downloads cover the embed's confirmation prompts and key
    // export.
    iframe.setAttribute(
      'sandbox',
      'allow-scripts allow-same-origin allow-forms allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox'
    )
    // Cross-origin WebAuthn is denied inside an iframe by default. Listing
    // the features without an origin scopes them to the frame's `src` origin,
    // so a document navigated into the frame later gains nothing.
    iframe.setAttribute('allow', 'publickey-credentials-get; publickey-credentials-create')
    iframe.src = url

    document.body.appendChild(iframe)

    return iframe
  }

  private async createPasskey(userId: string): Promise<PasskeyInfo> {
    if (!userId) throw new ConfigurationError('User ID is required for passkey creation')
    const { id, key } = await this.passkeyHandler.createPasskey({
      id: PasskeyHandler.randomPasskeyName(),
      seed: userId,
    })
    if (!key) throw new ConfigurationError('Passkey creation failed: no key material returned')
    return { passkeyId: id, passkeyKey: key }
  }

  private async getPasskeyKey(id: string): Promise<string> {
    const auth = await Authentication.fromStorage(this.storage)
    if (!auth?.userId) {
      throw new AuthenticationError('auth', 'User is required for passkey key derivation. Logout and login again.', 401)
    }
    return this.passkeyHandler.deriveAndExportKey({ id, seed: auth.userId })
  }

  private async getEntropy(recoveryParams: RecoveryParams): Promise<EntropyResponse> {
    switch (recoveryParams.recoveryMethod) {
      case RecoveryMethod.PASSWORD:
        return {
          recoveryPassword: recoveryParams.password,
        }
      case RecoveryMethod.AUTOMATIC:
        return {
          encryptionSession: recoveryParams.encryptionSession,
        }
      case RecoveryMethod.PASSKEY:
        return {
          passkey: recoveryParams.passkeyInfo
            ? {
                id: recoveryParams.passkeyInfo.passkeyId,
                // if passkey was just created don't re-derive key to avoid double popup
                key:
                  recoveryParams.passkeyInfo.passkeyKey ||
                  (await this.getPasskeyKey(recoveryParams.passkeyInfo.passkeyId)),
              }
            : {},
        }
      default:
        throw new ConfigurationError('Invalid recovery method')
    }
  }

  async configure(params: EmbeddedAccountConfigureParams): Promise<EmbeddedAccount> {
    await this.validateAndRefreshToken()

    const recoveryParams = params.recoveryParams ?? {
      recoveryMethod: RecoveryMethod.AUTOMATIC,
    }

    const [signer, entropy] = await Promise.all([this.ensureSigner(), this.getEntropy(recoveryParams)])

    const configureParams: SignerConfigureRequest = {
      chainId: params.chainId,
      entropy,
      accountType: params.accountType ?? AccountTypeEnum.SMART_ACCOUNT,
      chainType: params.chainType ?? ChainTypeEnum.EVM,
      getPasskeyKeyFn: async (id: string) => this.getPasskeyKey(id),
    }

    const account = await signer.configure(configureParams)

    return accountDetails(account)
  }

  async create(params: EmbeddedAccountCreateParams): Promise<EmbeddedAccount> {
    return this.createAccount(params)
  }

  async import(params: EmbeddedAccountImportParams): Promise<EmbeddedAccount> {
    return this.createAccount(params, { privateKey: params.privateKey })
  }

  private async createAccount(
    params: EmbeddedAccountCreateParams,
    imported?: { privateKey: string }
  ): Promise<EmbeddedAccount> {
    await this.validateAndRefreshToken()
    const recoveryParams = params.recoveryParams ?? { recoveryMethod: RecoveryMethod.AUTOMATIC }
    const auth = await Authentication.fromStorage(this.storage)
    if (!auth) {
      throw new SessionError(OPENFORT_AUTH_ERROR_CODES.NOT_LOGGED_IN, 'missing authentication')
    }
    if (recoveryParams.recoveryMethod === RecoveryMethod.PASSKEY) {
      recoveryParams.passkeyInfo = await this.createPasskey(auth.userId)
    }

    const [signer, entropy] = await Promise.all([this.ensureSigner(), this.getEntropy(recoveryParams)])
    const request = { accountType: params.accountType, chainType: params.chainType, chainId: params.chainId, entropy }
    const account = imported ? await signer.import({ ...imported, ...request }) : await signer.create(request)
    const result = accountDetails(account)
    this.eventEmitter.emit(OpenfortEvents.ON_EMBEDDED_WALLET_CREATED, result)
    return result
  }

  async recover(params: EmbeddedAccountRecoverParams): Promise<EmbeddedAccount> {
    await this.validateAndRefreshToken()

    const recoveryParams = params.recoveryParams ?? {
      recoveryMethod: RecoveryMethod.AUTOMATIC,
    }

    if (recoveryParams.recoveryMethod === RecoveryMethod.PASSKEY) {
      if (!recoveryParams.passkeyInfo?.passkeyId) {
        throw new ConfigurationError('Passkey ID must be provided for passkey recovery')
      }
      recoveryParams.passkeyInfo = {
        passkeyId: recoveryParams.passkeyInfo.passkeyId,
      }
    }

    const [signer, entropy] = await Promise.all([this.ensureSigner(), this.getEntropy(recoveryParams)])
    const account = await signer.recover({
      account: params.account,
      entropy,
    })
    const result = accountDetails(account)
    this.eventEmitter.emit(OpenfortEvents.ON_EMBEDDED_WALLET_RECOVERED, result)
    return result
  }

  /**
   * Signs an arbitrary payload with the configured signer.
   *
   * Deliberately does not emit {@link OpenfortEvents.ON_SIGNED_MESSAGE}: only the
   * caller knows whether what it signed was a user-facing message or an internal
   * digest such as a transaction intent's hash.
   */
  private async signWithSigner(
    payload: string | Uint8Array,
    options?: { hashMessage?: boolean; arrayifyMessage?: boolean }
  ): Promise<string> {
    await this.validateAndRefreshToken()

    const signer = await this.ensureSigner()
    const { hashMessage = true, arrayifyMessage = false } = options || {}
    const account = await Account.fromStorage(this.storage)
    return await signer.sign(payload, arrayifyMessage, hashMessage, account?.chainType)
  }

  /**
   * Signs a personal message using the configured signer
   * @param message The message to sign
   * @param options Optional parameters to control message signing behavior
   * @returns The signed message
   */
  async signMessage(
    message: string | Uint8Array,
    options?: { hashMessage?: boolean; arrayifyMessage?: boolean }
  ): Promise<string> {
    const signature = await this.signWithSigner(message, options)
    this.eventEmitter.emit(OpenfortEvents.ON_SIGNED_MESSAGE, { type: 'message', message, signature })

    return signature
  }

  /**
   * Signs a transaction intent's `nextAction.hash`. Wiring for {@link ProxyApi};
   * not a message-signing API.
   *
   * Never emits {@link OpenfortEvents.ON_SIGNED_MESSAGE} — a transaction intent is
   * not a message the user signed, and counting it here would reintroduce the
   * over-broad event this path used to produce by borrowing `signMessage`.
   *
   * @internal
   */
  async signTransactionIntentHash(hash: string | Uint8Array): Promise<string> {
    return await this.signWithSigner(hash, { hashMessage: true, arrayifyMessage: true })
  }

  async signTypedData(
    domain: TypedDataPayload['domain'],
    types: TypedDataPayload['types'],
    message: TypedDataPayload['message']
  ): Promise<string> {
    await this.validateAndRefreshToken()

    const signer = await this.ensureSigner()
    const account = await Account.fromStorage(this.storage)
    if (!account) {
      throw new SignerError(OPENFORT_AUTH_ERROR_CODES.MISSING_SIGNER, 'No account found')
    }
    const typesWithoutDomain = { ...types }
    delete typesWithoutDomain.EIP712Domain
    const { _TypedDataEncoder } = await import('@ethersproject/hash')
    const typedDataHash = _TypedDataEncoder.hash(domain, typesWithoutDomain, message)
    // signMessage emits ON_SIGNED_MESSAGE itself — do not emit here too.
    return await signMessage({
      hash: typedDataHash,
      type: 'typedData',
      eventEmitter: this.eventEmitter,
      implementationType: (account.implementationType || account.type)!,
      chainId: Number(account.chainId),
      signer,
      address: account.address,
      ownerAddress: account.ownerAddress,
      factoryAddress: account.factoryAddress,
      salt: account.salt,
    })
  }

  async exportPrivateKey(): Promise<string> {
    await this.validateAndRefreshToken()

    const signer = await this.ensureSigner()
    return await signer.export()
  }

  async setRecoveryMethod(previousRecovery: RecoveryParams, newRecovery: RecoveryParams): Promise<void> {
    await this.validateAndRefreshToken()

    const signer = await this.ensureSigner()

    const auth = await Authentication.fromStorage(this.storage)

    if (!auth) {
      throw new SessionError(OPENFORT_AUTH_ERROR_CODES.NOT_LOGGED_IN, 'missing authentication')
    }

    let passkeyInfo: PasskeyInfo | undefined
    let recoveryMethodDetails: RecoveryMethodDetails | undefined

    if (previousRecovery.recoveryMethod === RecoveryMethod.PASSKEY) {
      const acc = await Account.fromStorage(this.storage)
      if (!acc) {
        throw new ConfigurationError('missing account')
      }
      const passkeyId = acc?.recoveryMethodDetails?.passkeyId
      if (!passkeyId) {
        throw new ConfigurationError('missing passkey id for account')
      }
      if (!auth.userId) {
        throw new ConfigurationError('User ID is required for passkey key derivation')
      }
      const passkeyKey = await this.passkeyHandler.deriveAndExportKey({
        id: passkeyId,
        seed: auth.userId,
      })
      passkeyInfo = {
        passkeyId,
        passkeyKey,
      }
    } else if (newRecovery.recoveryMethod === RecoveryMethod.PASSKEY) {
      passkeyInfo = await this.createPasskey(auth.userId)
      recoveryMethodDetails = { passkeyId: passkeyInfo.passkeyId }
    }
    const methods = [previousRecovery, newRecovery]
    const recoveryPassword = methods.find((method) => method.recoveryMethod === RecoveryMethod.PASSWORD)?.password
    const encryptionSession = methods.find(
      (method) => method.recoveryMethod === RecoveryMethod.AUTOMATIC
    )?.encryptionSession

    if (!recoveryPassword && !encryptionSession) {
      throw new ConfigurationError('Password or encryption session is not provided')
    }

    await signer.setRecoveryMethod({
      recoveryMethod: newRecovery.recoveryMethod,
      recoveryPassword,
      encryptionSession,
      passkeyInfo,
    })

    const account = await Account.fromStorage(this.storage)
    if (account) {
      new Account({
        ...account,
        recoveryMethod: newRecovery.recoveryMethod,
        recoveryMethodDetails,
      }).save(this.storage)
    }
  }

  async get(): Promise<EmbeddedAccount> {
    await this.validateAndRefreshToken()
    const account = await Account.fromStorage(this.storage)
    if (!account) {
      throw new SignerError(OPENFORT_AUTH_ERROR_CODES.MISSING_SIGNER, 'No signer configured')
    }

    const auth = await Authentication.fromStorage(this.storage)
    if (!auth) {
      throw new SessionError(OPENFORT_AUTH_ERROR_CODES.NOT_LOGGED_IN, 'No access token found')
    }

    return accountDetails(account)
  }

  async list(requestParams?: ListAccountsParams): Promise<EmbeddedAccount[]> {
    await this.validateAndRefreshToken()
    const { clients, configuration } = this.sdk
    const auth = await Authentication.fromStorage(this.storage)
    if (!auth) {
      throw new SessionError(OPENFORT_AUTH_ERROR_CODES.NOT_LOGGED_IN, 'No access token found')
    }
    return withApiError(
      async () => {
        const response = await clients.accountsV2Api.getAccountsV2(
          { ...requestParams },
          {
            headers: authHeaders(auth, configuration.baseConfiguration.publishableKey),
          }
        )
        return response.data.data.map(embeddedAccount)
      },
      { context: 'list' }
    )
  }

  async getEmbeddedState(): Promise<EmbeddedState> {
    try {
      const auth = await Authentication.fromStorage(this.storage)
      if (!auth) {
        return EmbeddedState.UNAUTHENTICATED
      }

      const account = await Account.fromStorage(this.storage)
      if (!account) {
        return EmbeddedState.EMBEDDED_SIGNER_NOT_CONFIGURED
      }

      return EmbeddedState.READY
    } catch (error) {
      debugLog('Failed to get embedded state:', error)
      return EmbeddedState.UNAUTHENTICATED
    }
  }

  watchEmbeddedState(params: StateWatcher): () => void {
    const listener = { onChange: params.onChange, onError: params.onError }
    this.watchers.add(listener)
    if (this.watchers.size === 1) {
      let prevState: EmbeddedState | undefined
      const emitState = async () => {
        try {
          const state = await this.getEmbeddedState()
          if (prevState === state) return
          for (const watcher of [...this.watchers]) watcher.onChange(state, prevState)
          prevState = state
        } catch (error) {
          const cause = error instanceof Error ? error : new Error(String(error))
          for (const watcher of [...this.watchers]) watcher.onError?.(cause)
        }
      }
      emitState()
      const events = [
        OpenfortEvents.ON_AUTH_SUCCESS,
        OpenfortEvents.ON_LOGOUT,
        OpenfortEvents.ON_EMBEDDED_WALLET_CREATED,
        OpenfortEvents.ON_EMBEDDED_WALLET_RECOVERED,
      ] as const
      for (const event of events) this.eventEmitter.on(event, emitState)
      const interval = setInterval(emitState, params.pollingInterval ?? 2000)
      this.stopWatching = () => {
        clearInterval(interval)
        for (const event of events) this.eventEmitter.off(event, emitState)
      }
    }

    return () => {
      if (this.watchers.delete(listener) && !this.watchers.size) {
        this.stopWatching?.()
        this.stopWatching = undefined
      }
    }
  }

  async getEthereumProvider(options?: {
    feeSponsorship?: string
    chains?: Record<number, string>
    providerInfo?: {
      icon: `data:image/${string}`
      name: string
      rdns: string
    }
    announceProvider?: boolean
  }): Promise<Provider> {
    await this.ensureInitialized()

    const defaultOptions = {
      announceProvider: true,
    }
    const finalOptions = { ...defaultOptions, ...options }

    if (!this.provider) {
      this.provider = new EvmProvider({
        storage: this.storage,
        openfortEventEmitter: this.eventEmitter,
        ensureSigner: this.ensureSigner.bind(this),
        backendApiClients: this.sdk.clients,
        feeSponsorshipId: finalOptions.feeSponsorship,
        validateAndRefreshSession: this.validateAndRefreshToken.bind(this),
        chains: finalOptions.chains,
      })

      if (finalOptions.announceProvider) {
        announceProvider({
          info: { ...openfortProviderInfo, ...finalOptions.providerInfo },
          provider: this.provider,
        })
      }
    } else if (this.provider && finalOptions.feeSponsorship) {
      this.provider.updateFeeSponsorship(finalOptions.feeSponsorship)
    }

    return this.provider
  }

  async ping(delay: number): Promise<boolean> {
    try {
      if (delay > 0) {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, delay)
        })
      }

      // Probing an unconnected frame would consume its one handshake.
      const iframeManager = this.iframeManager
      if (!iframeManager?.isLoaded()) {
        return false
      }

      const auth = await Authentication.fromStorage(this.storage)
      if (!auth) return iframeManager.isLoaded()
      await iframeManager.getCurrentDevice(auth.userId)
      return true
    } catch (error) {
      debugLog('Ping failed:', error)
      return false
    }
  }

  getURL(): string {
    return this.sdk.configuration.iframeUrl
  }

  async setMessagePoster(poster: MessagePoster): Promise<void> {
    if (!poster || typeof poster.postMessage !== 'function') {
      throw new ConfigurationError('Invalid message poster')
    }

    this.messagePoster = poster
    this.messenger?.destroy()
    this.iframeManager?.destroy()
    this.clearConnection()
  }

  private clearConnection() {
    // Keep the EIP-6963 provider identity and its event subscriptions across logins.
    this.signer = null
    this.signerPromise = null
    this.iframeManager = null
    this.iframeManagerPromise = null
    this.messenger = null
  }

  private async handleLogout(): Promise<void> {
    let hadConfiguredAccount = false
    try {
      hadConfiguredAccount = (await Account.fromStorage(this.storage)) !== null
    } catch {}
    this.storage.remove(StorageKeys.ACCOUNT)

    if (typeof document === 'undefined' && !this.messagePoster) {
      this.clearConnection()
      return
    }

    try {
      if (this.signer && this.iframeManager?.isLoaded()) {
        await this.signer.disconnect()
      } else if (hadConfiguredAccount) {
        // After reload the iframe can still have persisted signer state.
        await this.flushIframeStateOnLogout()
      }
    } catch {
      // A stalled embed must not prevent local logout.
    }

    // A React Native WebView cannot reconnect after receiving DESTROY.
    this.iframeManager?.destroy({ notifyRemote: !this.messagePoster })
    if (typeof document !== 'undefined') document.getElementById('openfort-iframe')?.remove()
    this.clearConnection()
  }

  private async flushIframeStateOnLogout(): Promise<void> {
    const manager = await this.getIframeManager()
    const initPromise = manager.initialize({ suppressConnectionLostNotify: true })
    let deadlineTimer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        initPromise,
        new Promise<never>((_, reject) => {
          deadlineTimer = setTimeout(
            () => reject(new Error('Logout iframe flush: handshake deadline elapsed')),
            LOGOUT_FLUSH_HANDSHAKE_DEADLINE_MS
          )
        }),
      ])
    } finally {
      clearTimeout(deadlineTimer)
    }
    await manager.disconnect()
  }

  async onMessage(message: Record<string, unknown>): Promise<void> {
    if (!message || typeof message !== 'object') {
      return
    }

    // Browser-mode messages must never spin up an unconnected iframe.
    if (!this.messagePoster) return
    const isPenpalMessage =
      (message.namespace === 'penpal' && message.type === 'SYN') ||
      (message.penpal && typeof message.penpal === 'string')

    if (isPenpalMessage && this.messenger) {
      this.messenger.handleMessage(message)
      return
    }
    const iframeManager = await this.getIframeManager()
    await iframeManager.onMessage(message)
  }

  isReady(): boolean {
    return this.iframeManager?.isLoaded() || false
  }
}
