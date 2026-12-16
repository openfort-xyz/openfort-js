import { AuthApi, UserApi } from '../api/auth'
import { EmbeddedWalletApi } from '../api/embeddedWallet'
import { FundingApi } from '../api/funding'
import { ProxyApi } from '../api/proxy'
import { AuthManager } from '../auth/authManager'
import { type IStorage, StorageKeys } from '../storage/istorage'
import { LazyStorage } from '../storage/lazyStorage'
import { type OpenfortEventMap, OpenfortEvents } from '../types/types'
import { setDebug } from '../utils/debug'
import TypedEventEmitter from '../utils/typedEventEmitter'
import { type OpenfortSDKConfiguration, SDKConfiguration } from './config/config'
import { SDKContext } from './config/context'
import { OPENFORT_ERROR_CODES } from './errors/authErrorCodes'
import { ConfigurationError, OpenfortError } from './errors/openfortError'
import { InternalSentry } from './errors/sentry'
import type { IPasskeyHandler } from './passkey'
import { PasskeyHandler } from './passkey'

export class Openfort {
  private readonly context: SDKContext
  private readonly authManager: AuthManager
  private initialization?: Promise<void>
  private readonly authInstance: AuthApi
  private readonly embeddedWalletInstance: EmbeddedWalletApi
  private readonly userInstance: UserApi
  private readonly proxyInstance: ProxyApi
  private readonly fundingInstance: FundingApi
  private readonly handler: IPasskeyHandler

  public eventEmitter = new TypedEventEmitter<OpenfortEventMap>()
  private static globalEventEmitter?: TypedEventEmitter<OpenfortEventMap>

  get auth() {
    return this.authInstance
  }
  get embeddedWallet() {
    return this.embeddedWalletInstance
  }
  get user() {
    return this.userInstance
  }
  get proxy() {
    return this.proxyInstance
  }
  get funding() {
    return this.fundingInstance
  }
  get passkeyHandler() {
    return this.handler
  }

  constructor(options: OpenfortSDKConfiguration) {
    const configuration = new SDKConfiguration(options)
    const storage = new LazyStorage(configuration.baseConfiguration.publishableKey, configuration.storage)
    setDebug(Boolean(configuration.debug))

    if (!Openfort.globalEventEmitter) {
      Openfort.globalEventEmitter = this.eventEmitter
    } else {
      const events: (keyof OpenfortEventMap)[] = [
        ...Object.values(OpenfortEvents),
        'onAuthFlowOpen',
        'onAuthFlowClose',
        'onAuthFlowCancel',
      ]
      const forwardEvent = <K extends keyof OpenfortEventMap>(event: K) => {
        this.eventEmitter.on(event, (...args: OpenfortEventMap[K]) => {
          Openfort.globalEventEmitter?.emit(event, ...args)
        })
      }
      events.forEach(forwardEvent)
    }

    this.handler =
      options.overrides?.passkeyHandler ??
      new PasskeyHandler({
        rpId: options.shieldConfiguration?.passkeyRpId,
        rpName: options.shieldConfiguration?.passkeyRpName,
        displayName: options.shieldConfiguration?.passkeyDisplayName,
      })
    InternalSentry.init({ configuration })
    try {
      this.context = new SDKContext(configuration, storage, this.eventEmitter)
      this.authManager = new AuthManager(this.context)
      const initialize = this.waitForInitialization.bind(this)
      const validate = this.validateAndRefreshToken.bind(this)
      this.authInstance = new AuthApi(
        storage,
        this.authManager,
        async () => {
          await initialize()
          return this.authManager.validateAndRefreshToken()
        },
        initialize,
        this.eventEmitter
      )
      this.embeddedWalletInstance = new EmbeddedWalletApi(
        storage,
        validate,
        initialize,
        this.eventEmitter,
        this.handler,
        this.context
      )
      this.userInstance = new UserApi(storage, this.authManager, validate)
      this.fundingInstance = new FundingApi(this.context.clients)
      this.proxyInstance = new ProxyApi(
        storage,
        this.context.clients,
        validate,
        initialize,
        async () => (hash) => this.embeddedWallet.signTransactionIntentHash(hash)
      )
    } catch (error) {
      throw new ConfigurationError('Openfort SDK synchronous initialization failed', { cause: error })
    }
  }

  /** Get the global event emitter for subscribing to SDK events. */
  public static getEventEmitter(): TypedEventEmitter<OpenfortEventMap> {
    Openfort.globalEventEmitter ??= new TypedEventEmitter<OpenfortEventMap>()
    return Openfort.globalEventEmitter
  }

  /** Check storage lazily so constructing Openfort is safe during SSR. */
  public waitForInitialization(): Promise<void> {
    this.initialization ??= this.initializeAsync()
    return this.initialization
  }

  /**
   * Returns null when logged out or when the session is an HttpOnly cookie.
   */
  public async getAccessToken(): Promise<string | null> {
    await this.waitForInitialization()
    return this.authManager.getAccessToken()
  }

  /** Validates and refreshes the access token if needed. */
  public async validateAndRefreshToken(forceRefresh?: boolean): Promise<void> {
    await this.waitForInitialization()
    await this.authManager.validateAndRefreshToken(forceRefresh)
  }

  public static async isStorageAccessible(storage: IStorage): Promise<boolean> {
    try {
      const testKey = StorageKeys.TEST
      const testValue = 'openfort_storage_test'

      storage.save(testKey, testValue)
      const retrieved = await storage.get(testKey)
      storage.remove(testKey)

      // Verify the value was correctly stored and retrieved
      return retrieved === testValue
    } catch {
      return false
    }
  }

  private async initializeAsync(): Promise<void> {
    if (!(await Openfort.isStorageAccessible(this.context.storage))) {
      throw new OpenfortError(
        'Storage is not accessible. The SDK needs a working key/value store to persist the session. ' +
          'On React Native, ensure the app is code-signed (an unsigned build cannot use the keychain) ' +
          'and that expo-secure-store — or your `overrides.storage` implementation — is installed and reachable.',
        OPENFORT_ERROR_CODES.INVALID_CONFIGURATION
      )
    }
    this.context.initialized = true
  }
}
