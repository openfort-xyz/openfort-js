import type { AuthManager } from '../auth/authManager'
import { Authentication } from '../core/configuration/authentication'
import { OPENFORT_AUTH_ERROR_CODES } from '../core/errors/authErrorCodes'
import { ConfigurationError, SessionError } from '../core/errors/openfortError'
import type { IStorage } from '../storage/istorage'
import {
  type AddEmailOptions,
  type AddEmailResult,
  type AuthActionRequiredResponse,
  type AuthInitPayload,
  type AuthResponse,
  type InitializeOAuthOptions,
  type OAuthProvider,
  type OpenfortEventMap,
  OpenfortEvents,
  type SIWEInitResponse,
  type User,
} from '../types/types'
import type TypedEventEmitter from '../utils/typedEventEmitter'

async function requireSession(storage: IStorage, message = 'No authentication found') {
  const auth = await Authentication.fromStorage(storage)
  if (!auth) throw new SessionError(OPENFORT_AUTH_ERROR_CODES.NOT_LOGGED_IN, message)
  return auth
}

type LoginResult = AuthResponse | AuthActionRequiredResponse | string

export class AuthApi {
  constructor(
    private storage: IStorage,
    private authManager: AuthManager,
    private validateAndRefreshToken: () => Promise<void> | Promise<User | undefined>,
    private ensureInitialized: () => Promise<void>,
    private eventEmitter: TypedEventEmitter<OpenfortEventMap>
  ) {}

  private async login<T extends LoginResult>(init: AuthInitPayload, request: () => Promise<T>): Promise<T> {
    await this.ensureInitialized()
    if (await Authentication.fromStorage(this.storage)) {
      throw new SessionError(OPENFORT_AUTH_ERROR_CODES.ALREADY_LOGGED_IN, 'Already logged in')
    }
    this.eventEmitter.emit(OpenfortEvents.ON_AUTH_INIT, init)
    return this.completeLogin(init, request)
  }

  private async completeLogin<T extends LoginResult>(init: AuthInitPayload, request: () => Promise<T>): Promise<T> {
    try {
      const result = await request()
      if (typeof result !== 'object' || 'action' in result) return result
      if (result.token === null && (init.method === 'email' || init.method === 'phone')) return result
      new Authentication('session', result.token!, result.user?.id).save(this.storage)
      this.eventEmitter.emit(OpenfortEvents.ON_AUTH_SUCCESS, result)
      return result
    } catch (error) {
      this.eventEmitter.emit(OpenfortEvents.ON_AUTH_FAILURE, error as Error)
      throw error
    }
  }

  async logInWithEmailPassword({ email, password }: { email: string; password: string }): Promise<AuthResponse> {
    return this.login({ method: 'email' }, () => this.authManager.loginEmailPassword(email, password))
  }

  async signUpGuest(): Promise<AuthResponse> {
    return this.login({ method: 'guest' }, () => this.authManager.registerGuest())
  }

  async signUpWithEmailPassword({
    email,
    password,
    name,
    callbackURL,
  }: {
    email: string
    password: string
    name?: string
    callbackURL?: string
  }): Promise<AuthResponse | AuthActionRequiredResponse> {
    return this.login({ method: 'email' }, () =>
      this.authManager.signupEmailPassword(email, password, name || email, callbackURL)
    )
  }

  async initOAuth({
    provider,
    redirectTo,
    options,
  }: {
    provider: OAuthProvider
    redirectTo: string
    options?: InitializeOAuthOptions
  }): Promise<string> {
    return this.login({ method: 'oauth', provider }, () => this.authManager.initOAuth(provider, redirectTo, options))
  }

  async logInWithIdToken({ provider, token }: { provider: OAuthProvider; token: string }): Promise<AuthResponse> {
    return this.login({ method: 'idToken', provider }, () => this.authManager.loginWithIdToken(provider, token))
  }

  /** `token` is absent for cookie sessions: the OAuth callback carries only `user_id`. */
  async storeCredentials({ token, userId }: { token?: string; userId: string }): Promise<void> {
    await this.ensureInitialized()
    if (!userId) {
      throw new ConfigurationError('User ID is required to store credentials')
    }

    const urlEncToken = encodeURIComponent(token ?? '')

    new Authentication('session', urlEncToken, userId).save(this.storage)
  }

  /**
   * Logs the user out by flushing the signer and removing credentials.
   */
  async logout(): Promise<void> {
    const auth = await Authentication.fromStorage(this.storage)
    if (!auth) return
    try {
      if (auth.type !== 'third_party') {
        await this.authManager.logout(auth)
      }
    } catch (_error) {
      // Ignoring logout errors as we're clearing local state anyway
    }
    Authentication.clear(this.storage)
    this.eventEmitter.emit(OpenfortEvents.ON_LOGOUT)
  }

  async requestEmailOtp({ email }: { email: string }): Promise<void> {
    await this.ensureInitialized()
    const auth = await Authentication.fromStorage(this.storage)

    this.eventEmitter.emit(OpenfortEvents.ON_OTP_REQUEST, { method: 'email' })

    const anonymous = auth ? (await this.authManager.getUser(auth)).isAnonymous : false

    try {
      await this.authManager.requestEmailOTP(email, auth && !anonymous ? 'email-verification' : 'sign-in')
    } catch (error) {
      this.eventEmitter.emit(OpenfortEvents.ON_OTP_FAILURE, error as Error)
      throw error
    }
  }

  async logInWithEmailOtp({ email, otp }: { email: string; otp: string }): Promise<AuthResponse> {
    return this.login({ method: 'email' }, () => this.authManager.loginWithEmailOTP(email, otp))
  }

  async requestPhoneOtp({ phoneNumber }: { phoneNumber: string }): Promise<void> {
    await this.ensureInitialized()

    this.eventEmitter.emit(OpenfortEvents.ON_OTP_REQUEST, {
      method: 'phone',
      provider: 'phone',
    })

    try {
      await this.authManager.requestPhoneOtp(phoneNumber)
    } catch (error) {
      this.eventEmitter.emit(OpenfortEvents.ON_OTP_FAILURE, error as Error)
      throw error
    }
  }

  async linkPhoneOtp({ phoneNumber, otp }: { phoneNumber: string; otp: string }): Promise<AuthResponse> {
    await this.ensureInitialized()
    this.eventEmitter.emit(OpenfortEvents.ON_AUTH_INIT, { method: 'phone' })
    const auth = await requireSession(this.storage)
    return this.completeLogin({ method: 'phone' }, () => this.authManager.linkSMSOTP(phoneNumber, otp, auth))
  }

  async logInWithPhoneOtp({ phoneNumber, otp }: { phoneNumber: string; otp: string }): Promise<AuthResponse> {
    return this.login({ method: 'phone' }, () => this.authManager.loginWithSMSOTP(phoneNumber, otp))
  }

  async requestResetPassword({ email, redirectUrl }: { email: string; redirectUrl: string }): Promise<void> {
    await this.ensureInitialized()
    await this.authManager.requestResetPassword(email, redirectUrl)
  }

  async resetPassword({ password, token }: { password: string; token: string }): Promise<void> {
    await this.ensureInitialized()
    await this.authManager.resetPassword(password, token)
  }

  async requestEmailVerification({ email, redirectUrl }: { email: string; redirectUrl: string }): Promise<void> {
    await this.ensureInitialized()
    await this.authManager.requestEmailVerification(email, redirectUrl)
  }

  async verifyEmail({ token, callbackURL }: { token: string; callbackURL?: string }): Promise<void> {
    await this.ensureInitialized()
    await this.authManager.verifyEmail(token, callbackURL)
  }
  async verifyEmailOtp({ email, otp }: { email: string; otp: string }): Promise<void> {
    await this.ensureInitialized()
    await this.authManager.verifyEmailOtp(email, otp)
  }

  async initLinkOAuth({
    provider,
    redirectTo,
    options,
  }: {
    provider: OAuthProvider
    redirectTo: string
    options?: InitializeOAuthOptions
  }): Promise<string> {
    const user = await this.validateAndRefreshToken()
    const auth = await requireSession(this.storage)

    this.eventEmitter.emit(OpenfortEvents.ON_AUTH_INIT, {
      method: 'oauth',
      provider,
    })

    if (user?.isAnonymous ?? (await this.authManager.getUser(auth)).isAnonymous) {
      return this.authManager.linkOAuthToAnonymous(auth, provider, redirectTo)
    }

    return this.authManager.linkOAuth(auth, provider, redirectTo, options)
  }

  async unlinkOAuth({ provider }: { provider: OAuthProvider }) {
    await this.validateAndRefreshToken()
    const auth = await requireSession(this.storage)
    return this.authManager.unlinkOAuth(provider, auth)
  }

  async initSiwe({ address }: { address: string }): Promise<SIWEInitResponse> {
    await this.ensureInitialized()
    return this.authManager.initSIWE(address)
  }

  async initLinkSiwe({ address }: { address: string }): Promise<SIWEInitResponse> {
    await this.ensureInitialized()
    const auth = await requireSession(this.storage)
    return this.authManager.linkSIWE(address, auth)
  }

  async loginWithSiwe({
    signature,
    message,
    walletClientType,
    connectorType,
    address,
  }: {
    signature: string
    message: string
    walletClientType: string
    connectorType: string
    address: string
  }): Promise<AuthResponse> {
    return this.login({ method: 'siwe' }, () =>
      this.authManager.authenticateSIWE(signature, message, walletClientType, connectorType, address)
    )
  }

  async linkWithSiwe({
    signature,
    message,
    walletClientType,
    connectorType,
    address,
    chainId,
  }: {
    signature: string
    message: string
    walletClientType: string
    connectorType: string
    address: string
    chainId: number
  }) {
    await this.validateAndRefreshToken()
    const auth = await requireSession(this.storage)
    return this.authManager.linkWallet(signature, message, walletClientType, connectorType, address, chainId, auth)
  }

  async unlinkWallet({ address, chainId }: { address: string; chainId: number }) {
    await this.validateAndRefreshToken()
    const auth = await requireSession(this.storage)
    return this.authManager.unlinkWallet(address, chainId, auth)
  }

  async addEmail(options: AddEmailOptions): Promise<AddEmailResult> {
    const sessionUser = await this.validateAndRefreshToken()
    const auth = await requireSession(this.storage)

    if (sessionUser?.email ?? (await this.authManager.getUser(auth)).email) {
      throw new ConfigurationError('User already has an email')
    }

    return this.authManager.addEmail(options.email, options.callbackURL, auth)
  }
}

export class UserApi {
  constructor(
    private storage: IStorage,
    private authManager: AuthManager,
    private validateAndRefreshToken: () => Promise<void>
  ) {}

  async get(): Promise<User> {
    await this.validateAndRefreshToken()
    return this.authManager.getUser(await requireSession(this.storage, 'No access token found'))
  }
}
