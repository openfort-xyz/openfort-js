import type { SDKConfiguration } from '../core/config/config'
import { Authentication } from '../core/configuration/authentication'
import { OPENFORT_AUTH_ERROR_CODES } from '../core/errors/authErrorCodes'
import { OpenfortError, RecoveryError, SessionError, SignerError } from '../core/errors/openfortError'
import { sentry } from '../core/errors/sentry'
import { type IStorage, StorageKeys } from '../storage/istorage'
import type {
  AccountTypeEnum,
  ChainTypeEnum,
  EmbeddedWalletConnectionLostPayload,
  EntropyResponse,
  RecoveryMethod,
} from '../types/types'
import { randomUUID } from '../utils/crypto'
import { debugLog } from '../utils/debug'
import { ReactNativeMessenger } from './messaging'
import { CallOptions, type Connection, connect, type Messenger, PenpalError } from './messaging/browserMessenger'
import type { AccountRequest, IframeRequests, IframeResponses, RequestConfiguration } from './types'

export interface SignerConfigureRequest extends SignerCreateRequest {
  getPasskeyKeyFn: (id: string) => Promise<string>
}

export interface SignerCreateRequest {
  accountType: AccountTypeEnum
  chainType: ChainTypeEnum
  chainId?: number
  entropy?: EntropyResponse
}

export interface SignerImportRequest extends SignerCreateRequest {
  privateKey: string
}

export interface SignerRecoverRequest {
  account: string
  entropy?: EntropyResponse
}

type Method = keyof IframeRequests
type IframeAPI = {
  [K in Method]: (request: IframeRequests[K], options?: CallOptions) => Promise<IframeResponses[K]>
}

// Re-export error classes for backward compatibility
export class MissingRecoveryPasswordError extends RecoveryError {
  constructor() {
    super(
      OPENFORT_AUTH_ERROR_CODES.MISSING_RECOVERY_PASSWORD,
      'This embedded signer requires a password to be recovered',
      'password'
    )
  }
}

export class WrongPasskeyError extends RecoveryError {
  constructor() {
    super(OPENFORT_AUTH_ERROR_CODES.INCORRECT_PASSKEY, 'Wrong recovery passkey for this embedded signer', 'passkey')
  }
}

export class MissingProjectEntropyError extends RecoveryError {
  constructor() {
    super(OPENFORT_AUTH_ERROR_CODES.MISSING_PROJECT_ENTROPY, 'Project entropy is missing', 'entropy')
  }
}

export class WrongRecoveryPasswordError extends RecoveryError {
  constructor() {
    super(
      OPENFORT_AUTH_ERROR_CODES.WRONG_RECOVERY_PASSWORD,
      'Wrong recovery password for this embedded signer',
      'password'
    )
  }
}

export class NotConfiguredError extends SignerError {
  constructor() {
    super(OPENFORT_AUTH_ERROR_CODES.NOT_CONFIGURED, 'Signer is not configured')
  }
}

export class OTPRequiredError extends OpenfortError {
  constructor() {
    super(OPENFORT_AUTH_ERROR_CODES.OTP_REQUIRED, 'OTP verification required')
  }
}

/**
 * Thrown when the iframe does not respond to an RPC within the configured
 * timeout window. The handshake itself succeeded — penpal is connected — but
 * the remote method never resolved. In practice this means the iframe is
 * frozen, was reloaded/removed mid-call, or a postMessage was dropped.
 * Without a per-call timeout these promises hang forever and the caller sees
 * an endless "Processing" spinner with no error.
 */
export class IframeRpcTimeoutError extends SignerError {
  constructor(method: string, timeoutMs: number, description?: string) {
    // Subclasses must pass their copy through this parameter: OpenfortError
    // sets the readonly `error_description` (the field consumers are told to
    // display) from it, and patching `this.message` after super() would leave
    // the two diverged.
    super(
      OPENFORT_AUTH_ERROR_CODES.INTERNAL_ERROR,
      description ??
        `Iframe did not respond to ${method}() within ${timeoutMs}ms. The iframe may be frozen or unresponsive.`
    )
    this.name = 'IframeRpcTimeoutError'
  }
}

/**
 * Thrown when the iframe signer does not respond to a `sign` request within
 * the configured timeout window. Specialization of `IframeRpcTimeoutError`:
 * for sign the likely cause is a dismissed passkey/biometry prompt rather
 * than a frozen iframe.
 */
export class IframeSignTimeoutError extends IframeRpcTimeoutError {
  constructor(timeoutMs: number) {
    super(
      'sign',
      timeoutMs,
      `Iframe signer did not respond within ${timeoutMs}ms. The signing prompt may have been dismissed or the iframe is unresponsive.`
    )
    this.name = 'IframeSignTimeoutError'
  }
}

/**
 * Thrown when an RPC was aborted because the iframe connection was torn down
 * while the call was in flight — a concurrent RPC timed out (poisoning the
 * manager) or the consumer destroyed it (e.g. logout). The operation did not
 * complete on this side of the transport; the next operation rebuilds a fresh
 * connection. Replaces penpal's internal CONNECTION_DESTROYED error, which is
 * not part of the SDK's public error surface and cannot be instanceof-checked
 * by consumers.
 */
export class IframeConnectionDestroyedError extends SignerError {
  constructor(method: string) {
    super(OPENFORT_AUTH_ERROR_CODES.INTERNAL_ERROR, `Iframe connection was closed while ${method}() was in flight.`)
    this.name = 'IframeConnectionDestroyedError'
  }
}

/**
 * Thrown when the iframe signer returns a response without a signature
 * (empty string, undefined, or null). The transport succeeded but the
 * payload is unusable — posting it downstream would create a malformed
 * UserOperation, so fail fast instead.
 */
export class IframeSignEmptyResponseError extends SignerError {
  constructor() {
    super(OPENFORT_AUTH_ERROR_CODES.INTERNAL_ERROR, 'Iframe signer returned an empty signature.')
    this.name = 'IframeSignEmptyResponseError'
  }
}

// A timeout only bounds the wait. The iframe can still complete a mutation.
const MUTATION_TIMEOUT_MS = 120_000
const timeouts: Record<Method, number> = {
  create: MUTATION_TIMEOUT_MS,
  import: MUTATION_TIMEOUT_MS,
  recover: MUTATION_TIMEOUT_MS,
  switchChain: MUTATION_TIMEOUT_MS,
  export: MUTATION_TIMEOUT_MS,
  setRecoveryMethod: MUTATION_TIMEOUT_MS,
  sign: 90_000, // Includes the biometric prompt.
  getCurrentDevice: 30_000,
  logout: 10_000,
}

const iframeErrors = new Map<string, { error: new () => OpenfortError; clearAccount: boolean }>([
  ['not-configured-error', { error: NotConfiguredError, clearAccount: true }],
  ['missing-user-entropy-error', { error: MissingRecoveryPasswordError, clearAccount: true }],
  ['missing-project-entropy-error', { error: MissingProjectEntropyError, clearAccount: true }],
  ['incorrect-user-entropy-error', { error: WrongRecoveryPasswordError, clearAccount: false }],
  ['missing-passkey-error', { error: MissingRecoveryPasswordError, clearAccount: true }],
  ['incorrect-passkey-error', { error: WrongPasskeyError, clearAccount: false }],
  ['otp-required-error', { error: OTPRequiredError, clearAccount: false }],
])

/**
 * Thrown when the consumer calls `destroy()` on an `IframeManager` before its
 * connection handshake has finished. The two paths that produce this error are
 * (a) `initialize()` called on a manager that was already destroyed, and
 * (b) `destroy()` racing an in-flight `initialize()` (component unmount during
 * the penpal handshake). The original "configure your origin" copy is
 * intentionally NOT surfaced here, because it misled customers (Sentry
 * OPENFORT-JS-HD) into believing their dashboard origin config was wrong when
 * the real cause was a teardown race.
 */
export class SessionEndedBeforeSetupError extends OpenfortError {
  constructor() {
    super(OPENFORT_AUTH_ERROR_CODES.INTERNAL_ERROR, 'Wallet session ended before setup completed.')
  }
}

/**
 * Thrown when the penpal handshake does not complete within the connection
 * window — the iframe never replied to SYN/ACK. Distinct from a dashboard
 * origin misconfiguration: a timeout usually means the embed page is
 * unreachable, blocked by CSP, or the network dropped the load. Collapsing it
 * into the native-app "configure your origin" copy misled web users whose
 * origin was fine (Sentry OPENFORT-JS-D0, seen on playground.openfort.io). The
 * original PenpalError is kept as `cause` so callers can still inspect
 * `code === 'CONNECTION_TIMEOUT'`.
 */
export class IframeHandshakeTimeoutError extends OpenfortError {
  constructor(timeoutMs: number, cause: unknown) {
    super(
      OPENFORT_AUTH_ERROR_CODES.INTERNAL_ERROR,
      `Failed to establish iframe connection within ${timeoutMs}ms. The embedded wallet page did not respond — it may be unreachable or blocked by CSP/network.`,
      { cause }
    )
    this.name = 'IframeHandshakeTimeoutError'
  }
}

/**
 * Penpal handshake timeout used by `doInitialize()`'s `connect()` call. Named
 * so `IframeHandshakeTimeoutError` reports the value actually used.
 */
const HANDSHAKE_TIMEOUT_MS = 10_000

type IframeConnectionLostReason = EmbeddedWalletConnectionLostPayload['reason']

interface IframeManagerCallbacks {
  /**
   * Invoked when the connection degrades: an RPC or the handshake timed out,
   * or the embed page reloaded mid-session and re-handshaked. The parent
   * (EmbeddedWalletApi) surfaces this to consumers as an SDK event — see
   * {@link OpenfortEvents.ON_EMBEDDED_WALLET_CONNECTION_LOST} for the
   * per-reason semantics.
   */
  onConnectionLost?: (reason: IframeConnectionLostReason) => void
}

export class IframeManager {
  private connection: Connection<IframeAPI> | undefined

  private remote: IframeAPI | undefined

  private isInitialized = false

  private initializationPromise: Promise<void> | null = null

  private isDestroyed = false

  public hasFailed = false

  /**
   * When true, a handshake CONNECTION_TIMEOUT does not fire the
   * onConnectionLost callback. Set per-initialize() by callers that retry the
   * handshake themselves (createSigner's first attempt): hosts must not react
   * to a "loss" the SDK is about to recover from transparently. Applies to
   * the doInitialize() started by that call; concurrent initialize() callers
   * share the initiator's choice.
   */
  private suppressHandshakeLostNotify = false

  /**
   * Ensures the mid-session re-handshake Sentry report fires at most once per
   * manager instance — a crash-looping embed re-handshakes repeatedly and
   * would otherwise flood Sentry with identical events.
   */
  private hasReportedRemoteReconnect = false

  constructor(
    readonly sdkConfiguration: SDKConfiguration,
    private readonly storage: IStorage,
    private readonly messenger: Messenger,
    private readonly callbacks: IframeManagerCallbacks = {}
  ) {}

  /**
   * Notify the parent of a connection-health transition. Consumer callbacks
   * must never break connection handling, so failures are logged and dropped.
   */
  private notifyConnectionLost(reason: IframeConnectionLostReason): void {
    try {
      this.callbacks.onConnectionLost?.(reason)
    } catch (callbackError) {
      debugLog('onConnectionLost callback threw, swallowing:', callbackError)
    }
  }

  /**
   * Throws if the manager has been destroyed. Called at each `await`
   * checkpoint during initialization: every await is a yield point where the
   * consumer's `destroy()` can run, so we must re-check afterwards and reject
   * with a precise teardown error rather than the misleading "configure your
   * origin" hint.
   */
  private assertAlive(): void {
    if (this.isDestroyed) {
      throw new SessionEndedBeforeSetupError()
    }
  }

  /**
   * Initialize the connection to the iframe/WebView.
   *
   * `suppressConnectionLostNotify` prevents a handshake timeout from firing
   * the onConnectionLost callback — used by callers that retry the handshake
   * themselves and only want the final failure surfaced to hosts.
   */
  public async initialize(options?: { suppressConnectionLostNotify?: boolean }): Promise<void> {
    // Refuse to resurrect a destroyed manager.
    this.assertAlive()

    // If already initialized, return immediately
    if (this.isInitialized) {
      return
    }

    // If this IframeManager has failed before, throw the original error
    // This will trigger recreation at the parent level
    if (this.hasFailed) {
      throw new OpenfortError(
        OPENFORT_AUTH_ERROR_CODES.INTERNAL_ERROR,
        'Failed to establish iFrame connection: Previous connection attempt failed'
      )
    }

    // If initialization is in progress, return the existing promise
    if (this.initializationPromise) {
      await this.initializationPromise
      // The in-flight initializer may have been cancelled by destroy().
      this.assertAlive()
      return
    }

    // Start new initialization
    this.suppressHandshakeLostNotify = options?.suppressConnectionLostNotify ?? false
    this.initializationPromise = this.doInitialize()

    try {
      await this.initializationPromise
      // destroy() may have fired while we were awaiting the handshake.
      this.assertAlive()
      this.isInitialized = true
    } catch (error) {
      // Clear the promise on failure
      this.initializationPromise = null
      // A teardown-race failure must NOT be treated as a permanent failure of
      // this instance — the consumer destroyed us intentionally, not because
      // the handshake itself failed. Don't set hasFailed.
      if (error instanceof SessionEndedBeforeSetupError) {
        throw error
      }
      // Mark as failed so this instance won't be reused
      this.hasFailed = true
      throw error
    }
  }

  /**
   * Performs the actual initialization work
   */
  private async doInitialize(): Promise<void> {
    debugLog('Initializing IframeManager connection...')

    // Entry checkpoint — if destroy() ran between scheduling and execution
    // of doInitialize, bail out before touching the messenger.
    this.assertAlive()

    // The messenger is NOT initialized here — connect() initializes it with
    // the proper penpal message validator. Messenger initialization is
    // first-wins, so initializing here would lock in a permissive validator
    // and make ReactNativeMessenger flush buffered handshake messages before
    // connect()/shakeHands register their handlers, dropping the iframe's
    // first SYN.
    this.connection = connect<IframeAPI>({
      messenger: this.messenger,
      timeout: HANDSHAKE_TIMEOUT_MS,
      log: debugLog,
      onRemoteReconnect: () => {
        // The embed re-handshaked mid-session with a new participant id —
        // usually the page reloaded (browser memory pressure, crash, manual
        // reload), occasionally the child's own connect-retry after a dropped
        // final ACK. The transport has already recovered; what may be gone is
        // the iframe's in-memory signer state, so the next operation can
        // report NOT_CONFIGURED. Without this hook the reload is invisible
        // and that failure looks like data corruption.
        debugLog('Iframe re-connected mid-session — embed page likely reloaded, in-memory signer state may be lost')
        if (!this.hasReportedRemoteReconnect) {
          this.hasReportedRemoteReconnect = true
          sentry.captureException(new Error('Openfort iframe re-handshaked mid-session (embed page reloaded)'))
        }
        this.notifyConnectionLost('iframe-reloaded')
      },
    })

    try {
      this.remote = await this.connection.promise
      // Post-await checkpoint: if destroy() ran while we awaited the
      // handshake, throw the teardown error instead of treating this as a
      // successful connection.
      this.assertAlive()
      debugLog('IframeManager connection established')
    } catch (error) {
      // Teardown race — surface the precise error, not the misleading hint.
      if (this.isDestroyed) {
        debugLog('Connection rejected after destroy() — surfacing teardown error')
      }
      this.assertAlive()
      sentry.captureException(error)
      // Internal cleanup only — do NOT mark `isDestroyed`. The consumer hasn't
      // torn the manager down; the handshake itself failed. Marking it
      // destroyed here would shadow the genuine "configure your origin" hint
      // on any subsequent `initialize()` call.
      this.clearConnection()
      debugLog('Failed to establish connection:', error)

      // A penpal CONNECTION_TIMEOUT is the common handshake failure (Sentry
      // OPENFORT-JS-D0). Surface it as a typed timeout instead of the native-app
      // "configure your origin" copy below, which is wrong for web embeds whose
      // origin is correctly configured.
      if (error instanceof PenpalError && error.code === 'CONNECTION_TIMEOUT') {
        // Suppressed when the caller retries the handshake itself (see
        // initialize) — the retry attempt initializes unsuppressed, so a
        // final failure still notifies exactly once.
        if (!this.suppressHandshakeLostNotify) {
          this.notifyConnectionLost('handshake-timeout')
        }
        throw new IframeHandshakeTimeoutError(HANDSHAKE_TIMEOUT_MS, error)
      }

      const err = error as PenpalError
      throw new OpenfortError(
        OPENFORT_AUTH_ERROR_CODES.INTERNAL_ERROR,
        `Failed to establish iFrame connection: ${err.cause || err.message}

        In apps built with:
        - react native
        - swift
        - unity (non-webgl)

        You must configure your origin in the openfort dashboard before using the embedded wallet.
        `,
        // Routed through `docsPath` rather than written into the string so the
        // URL tracks the configured docs base for ecosystem SDKs, and so the
        // link is readable from `error.docsUrl` without parsing the prose.
        { cause: error, docsPath: 'configuration/native-apps' }
      )
    }
  }

  /**
   * Tear down any in-flight connection state without marking the manager
   * as destroyed. Used by `doInitialize()` on handshake failure so the
   * "configure your origin" hint is still reachable on retry. The public
   * `destroy()` method calls this in addition to setting `isDestroyed`.
   *
   * Internal cleanup never notifies the remote by default: sending a penpal
   * DESTROY tells the child to remove its message listeners, and a React
   * Native WebView child (which the SDK cannot reload) then becomes
   * permanently unreachable — every rebuild handshake after an RPC timeout
   * would dead-end. Only a deliberate, final teardown (`destroy()` in browser
   * mode) notifies the remote.
   */
  private clearConnection(notifyRemote = false): void {
    if (this.connection) {
      try {
        this.connection.destroy(notifyRemote)
      } catch (cleanupError) {
        // Teardown should never crash the consumer. If penpal's destroy
        // throws (it can — see the original OPENFORT-JS-HD report), log
        // and continue.
        debugLog('clearConnection: connection.destroy() threw, swallowing:', cleanupError)
      }
    }
    this.remote = undefined
    this.isInitialized = false
    this.connection = undefined
    this.initializationPromise = null
  }

  private async ensureConnection(): Promise<IframeAPI> {
    if (!this.isInitialized || !this.remote) {
      await this.initialize()
    }

    if (!this.remote) {
      throw new OpenfortError(OPENFORT_AUTH_ERROR_CODES.INTERNAL_ERROR, 'Failed to establish connection')
    }

    return this.remote
  }

  private async rpc<K extends Method>(
    method: K,
    buildRequest: () => IframeRequests[K] | Promise<IframeRequests[K]>
  ): Promise<IframeResponses[K]> {
    if (
      (method === 'create' || method === 'import' || method === 'recover') &&
      !this.sdkConfiguration.shieldConfiguration
    ) {
      throw new Error('shieldConfiguration is required')
    }
    const remote = await this.ensureConnection()
    const request = await buildRequest()
    // Signing can race with destroy() while reading authentication.
    if (method === 'sign') this.assertAlive()
    const timeoutMs = timeouts[method]
    try {
      const response = await remote[method](request, new CallOptions({ timeout: timeoutMs }))
      if (method !== 'logout' && 'error' in response) {
        const failure = iframeErrors.get(String(response.error))
        // Unknown errors must also take an unusable account out of READY.
        if (!failure || failure.clearAccount) this.storage.remove(StorageKeys.ACCOUNT)
        if (failure) throw new failure.error()
        throw new OpenfortError(OPENFORT_AUTH_ERROR_CODES.INTERNAL_ERROR, `Unknown error: ${response.error}`)
      }
      return response
    } catch (error) {
      if (error instanceof PenpalError && error.code === 'METHOD_CALL_TIMEOUT') {
        this.hasFailed = true
        this.clearConnection()
        // Logout is deliberate teardown, so it must not trigger a WebView reload.
        if (method !== 'logout') {
          this.notifyConnectionLost('rpc-timeout')
        }
        throw method === 'sign' ? new IframeSignTimeoutError(timeoutMs) : new IframeRpcTimeoutError(method, timeoutMs)
      }
      if (error instanceof PenpalError && error.code === 'CONNECTION_DESTROYED') {
        // A remote destroy must also force the next operation to rebuild.
        this.hasFailed = true
        throw new IframeConnectionDestroyedError(method)
      }
      throw error
    }
  }

  private async configuration(): Promise<{ playerID: string; requestConfiguration: RequestConfiguration }> {
    const auth = await Authentication.fromStorage(this.storage)
    if (!auth) {
      throw new SessionError(OPENFORT_AUTH_ERROR_CODES.NOT_LOGGED_IN, 'Must be authenticated to create a signer')
    }
    const config = this.sdkConfiguration
    const token = auth.token || undefined
    return {
      playerID: auth.userId,
      requestConfiguration: {
        thirdPartyProvider: auth.thirdPartyProvider,
        thirdPartyTokenType: auth.thirdPartyTokenType,
        token,
        cookieSession: config.cookieSession || undefined,
        publishableKey: config.baseConfiguration.publishableKey,
        openfortURL: config.backendUrl,
        shieldAuthentication: {
          auth: 'openfort',
          authProvider: auth.thirdPartyProvider,
          token,
          tokenType: auth.thirdPartyTokenType,
        },
        shieldAPIKey: config.shieldConfiguration?.shieldPublishableKey || '',
        shieldURL: config.shieldUrl,
        encryptionKey: undefined,
        appNativeIdentifier: config.nativeAppIdentifier,
      },
    }
  }

  private async accountRequest(entropy?: EntropyResponse): Promise<AccountRequest> {
    const { playerID, requestConfiguration: config } = await this.configuration()
    return {
      uuid: randomUUID(),
      playerID,
      recovery: { ...config.shieldAuthentication, encryptionSession: entropy?.encryptionSession },
      publishableKey: config.publishableKey,
      shieldAPIKey: config.shieldAPIKey,
      accessToken: config.token ?? null,
      cookieSession: config.cookieSession,
      thirdPartyProvider: config.thirdPartyProvider ?? null,
      thirdPartyTokenType: config.thirdPartyTokenType ?? null,
      encryptionKey: entropy?.recoveryPassword ?? null,
      encryptionSession: entropy?.encryptionSession ?? null,
      passkey: entropy?.passkey ?? null,
      openfortURL: config.openfortURL,
      shieldURL: config.shieldURL,
      nativeAppIdentifier: config.appNativeIdentifier ?? null,
    }
  }

  async create({ entropy, accountType, chainType, chainId }: SignerCreateRequest): Promise<IframeResponses['create']> {
    return this.rpc('create', async () => ({
      ...(await this.accountRequest(entropy)),
      action: 'create',
      accountType,
      chainType,
      chainId: chainId ?? null,
    }))
  }

  async import({
    entropy,
    accountType,
    chainType,
    chainId,
    privateKey,
  }: SignerImportRequest): Promise<IframeResponses['import']> {
    return this.rpc('import', async () => ({
      ...(await this.accountRequest(entropy)),
      action: 'import',
      accountType,
      chainType,
      chainId: chainId ?? null,
      privateKey,
    }))
  }

  async recover({ entropy, account }: SignerRecoverRequest): Promise<IframeResponses['recover']> {
    return this.rpc('recover', async () => ({
      ...(await this.accountRequest(entropy)),
      action: 'recover',
      account,
    }))
  }

  async sign(
    message: string | Uint8Array,
    requireArrayify?: boolean,
    requireHash?: boolean,
    chainType?: string
  ): Promise<string> {
    const { signature } = await this.rpc('sign', async () => ({
      uuid: randomUUID(),
      action: 'sign',
      message,
      requireArrayify,
      requireHash,
      ...(chainType ? { chainType } : {}),
      requestConfiguration: (await this.configuration()).requestConfiguration,
    }))
    if (!signature) throw new IframeSignEmptyResponseError()
    return signature
  }

  async switchChain(chainId: number): Promise<IframeResponses['switchChain']> {
    return this.rpc('switchChain', async () => ({
      uuid: randomUUID(),
      action: 'switch-chain',
      chainId,
      requestConfiguration: (await this.configuration()).requestConfiguration,
    }))
  }

  async export(): Promise<string> {
    const response = await this.rpc('export', async () => ({
      uuid: randomUUID(),
      action: 'export',
      requestConfiguration: (await this.configuration()).requestConfiguration,
    }))
    return response.key
  }

  async setRecoveryMethod(
    recoveryMethod: RecoveryMethod,
    recoveryPassword?: string,
    encryptionSession?: string,
    passkeyKey?: string,
    passkeyId?: string
  ): Promise<void> {
    await this.rpc('setRecoveryMethod', async () => ({
      uuid: randomUUID(),
      action: 'set-recovery-method',
      recoveryMethod,
      recoveryPassword,
      encryptionSession,
      passkeyKey,
      passkeyId,
      requestConfiguration: (await this.configuration()).requestConfiguration,
    }))
  }

  async getCurrentDevice(playerID: string): Promise<IframeResponses['getCurrentDevice'] | null> {
    try {
      return await this.rpc('getCurrentDevice', () => ({ uuid: randomUUID(), action: 'get-current-device', playerID }))
    } catch (error) {
      if (error instanceof NotConfiguredError) return null
      throw error
    }
  }

  async disconnect(): Promise<void> {
    await this.rpc('logout', () => ({ uuid: randomUUID() }))
  }

  async onMessage(message: unknown): Promise<void> {
    if (!(this.messenger instanceof ReactNativeMessenger)) return
    // Start the handshake without blocking delivery of the first SYN.
    if (!this.isInitialized && !this.connection) {
      this.initialize().catch((error) => debugLog('Failed to initialize connection:', error))
    }
    this.messenger.handleMessage(message)
  }

  isLoaded(): boolean {
    return this.isInitialized && this.remote !== undefined
  }

  destroy(options?: { notifyRemote?: boolean }): void {
    // Idempotent: second call is a no-op. The first call marks the manager
    // dead immediately, so any in-flight `initialize()` sees `isDestroyed`
    // on its post-await checkpoint and rejects with
    // `SessionEndedBeforeSetupError` instead of falling through to the
    // misleading "configure your origin" branch.
    if (this.isDestroyed) {
      return
    }
    this.isDestroyed = true
    // Don't destroy messenger here - it's managed by EmbeddedWalletApi
    // and needs to be recreated fresh on retry.
    //
    // notifyRemote defaults to true: a deliberate destroy in browser mode
    // tells the disposable iframe child to release its resources. Pass false
    // when the remote must stay connectable (React Native WebView child —
    // see clearConnection).
    this.clearConnection(options?.notifyRemote ?? true)
  }
}
