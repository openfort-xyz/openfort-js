import type { SDKContext } from '../core/config/context'
import { Authentication, authHeaders } from '../core/configuration/authentication'
import { OPENFORT_AUTH_ERROR_CODES } from '../core/errors/authErrorCodes'
import {
  AuthenticationError,
  ConfigurationError,
  OpenfortError,
  RequestError,
  SessionError,
} from '../core/errors/openfortError'
import { call, withApiError } from '../core/errors/withApiError'
import {
  AuthActionRequiredActions,
  type AuthActionRequiredResponse,
  type AuthResponse,
  type InitializeOAuthOptions,
  type OAuthProvider,
  OpenfortEvents,
  type SIWEInitResponse,
  type ThirdPartyAuthProvider,
  type User,
} from '../types/types'

function mapUser(user: Partial<User> | null | undefined): User {
  if (!user) {
    throw new OpenfortError(OPENFORT_AUTH_ERROR_CODES.INTERNAL_ERROR, 'User data is missing')
  }
  return {
    id: user.id || '',
    email: user.email,
    name: user.name ?? undefined,
    image: user.image ?? undefined,
    emailVerified: user.emailVerified,
    isAnonymous: user.isAnonymous,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    phoneNumber: user.phoneNumber,
    phoneNumberVerified: user.phoneNumberVerified,
    linkedAccounts: user.linkedAccounts,
    metadata: user.metadata,
  }
}

function socialRequest(provider: OAuthProvider, callbackURL: string, options?: InitializeOAuthOptions) {
  return {
    provider,
    callbackURL,
    scopes: options?.scopes?.split(' '),
    disableRedirect: options?.skipBrowserRedirect ?? false,
  }
}

function isSessionRejected(error: unknown): boolean {
  if (error instanceof SessionError) return true
  return error instanceof OpenfortError && (error.statusCode === 401 || error.statusCode === 403)
}

export class AuthManager {
  private refresh?: Promise<User | undefined>

  constructor(private readonly context: SDKContext) {}

  private get publishableKey() {
    return this.context.configuration.baseConfiguration.publishableKey
  }

  async getAccessToken(): Promise<string | null> {
    const { configuration, storage } = this.context
    if (!configuration.thirdPartyAuth) return (await Authentication.fromStorage(storage))?.token || null
    const { getAccessToken, provider } = configuration.thirdPartyAuth
    if (!getAccessToken || !provider) {
      throw new ConfigurationError(
        'Third party is not configured. Please configure getAccessToken and ' +
          'thirdPartyAuthProvider in your Openfort instance'
      )
    }

    const token = await getAccessToken()

    if (!token) {
      throw new AuthenticationError(OPENFORT_AUTH_ERROR_CODES.INVALID_TOKEN, 'Could not get access token')
    }

    let userId = (await Authentication.fromStorage(storage))?.userId

    if (!userId) {
      const result = await this.authenticateThirdParty(provider, token)
      userId = result.userId
    }

    new Authentication('third_party', token, userId, provider, 'idToken').save(storage)

    return token
  }

  validateAndRefreshToken(forceRefresh?: boolean): Promise<User | undefined> {
    this.refresh ??= this.refreshCredentials(forceRefresh).finally(() => {
      this.refresh = undefined
    })
    return this.refresh
  }

  private async refreshCredentials(forceRefresh?: boolean): Promise<User | undefined> {
    const { storage, eventEmitter, configuration } = this.context
    if (configuration.thirdPartyAuth) {
      await this.getAccessToken()
      return
    }
    const auth = await Authentication.fromStorage(storage)
    if (!auth) {
      throw new SessionError(OPENFORT_AUTH_ERROR_CODES.NOT_LOGGED_IN, 'Must be logged in to validate and refresh token')
    }
    let credentials: AuthResponse
    try {
      credentials = await this.validateCredentials(auth, forceRefresh)
    } catch (error) {
      // A network error, timeout or 5xx says nothing about the session; ending it there
      // logged users out every time they lost connection.
      if (isSessionRejected(error)) {
        Authentication.clear(storage)
        eventEmitter.emit(OpenfortEvents.ON_LOGOUT)
      }
      throw error
    }
    if (!credentials.user?.id) {
      throw new RequestError('No user found in credentials')
    }
    if (credentials.token !== auth.token) {
      new Authentication('session', credentials.token!, credentials.user.id).save(storage)
    }
    return credentials.user
  }

  private get api() {
    return this.context.clients.authApi
  }

  private options(auth?: Authentication) {
    return { headers: authHeaders(auth?.thirdPartyProvider || auth?.token ? auth : undefined, this.publishableKey) }
  }

  // With HttpOnly cookies a successful login has no readable token. An
  // empty string marks a session, null still means verification is pending.
  private async sessionToken(token?: string | null): Promise<string | null> {
    if (!this.context.configuration.cookieSession || token) return token ?? null
    const response = await this.api.getSessionGet(undefined, this.options())
    return response.data?.session ? '' : null
  }

  private login(
    context: string,
    request: () => Promise<{ data: { token?: string | null; user?: unknown } }>
  ): Promise<AuthResponse> {
    return withApiError(
      async () => {
        const { data } = await request()
        return { token: await this.sessionToken(data.token), user: mapUser(data.user as User) }
      },
      { context }
    )
  }

  async initOAuth(provider: OAuthProvider, redirectUrl: string, options?: InitializeOAuthOptions): Promise<string> {
    const data = await call('initOAuth', () =>
      this.api.socialSignIn({ socialSignInRequest: socialRequest(provider, redirectUrl, options) }, this.options())
    )
    return data.url || ''
  }

  async linkOAuthToAnonymous(auth: Authentication, provider: OAuthProvider, callbackURL: string): Promise<string> {
    const data = await call('initOAuth', () =>
      this.api.socialSignIn(
        { socialSignInRequest: { provider, callbackURL } },
        { headers: { authorization: `Bearer ${auth.token}`, 'x-project-key': this.publishableKey } }
      )
    )
    return data.url || ''
  }

  registerGuest() {
    return this.login('registerGuest', () => this.api.signInAnonymousPost(this.options()))
  }

  loginWithIdToken(provider: OAuthProvider, token: string) {
    return this.login('loginWithIdToken', () =>
      this.api.socialSignIn({ socialSignInRequest: { provider, idToken: { token } } }, this.options())
    )
  }

  async authenticateThirdParty(provider: ThirdPartyAuthProvider, token: string) {
    const data = await call('authenticateThirdParty', () =>
      this.context.clients.userApi.thirdPartyV2({ thirdPartyOAuthRequest: { provider, token } }, this.options())
    )
    return { userId: data.id }
  }

  async initSIWE(address: string): Promise<SIWEInitResponse> {
    const { nonce } = await call('initSIWE', () =>
      this.api.siweNoncePost({ siweNoncePostRequest: { walletAddress: address } }, this.options())
    )
    return { address, nonce }
  }

  async linkSIWE(address: string, auth: Authentication): Promise<SIWEInitResponse> {
    const { nonce } = await call('linkSIWE', () =>
      this.api.linkSiweNoncePost({ siweNoncePostRequest: { walletAddress: address } }, this.options(auth))
    )
    return { address, nonce }
  }

  authenticateSIWE(
    signature: string,
    message: string,
    walletClientType: string,
    connectorType: string,
    address: string
  ) {
    return this.login('authenticateSIWE', () =>
      this.api.siweVerifyPost(
        { siweVerifyPostRequest: { signature, walletAddress: address, message, walletClientType, connectorType } },
        this.options()
      )
    )
  }

  loginEmailPassword(email: string, password: string) {
    return this.login('loginEmailPassword', () =>
      this.api.signInEmailPost({ signInEmailPostRequest: { email, password } }, this.options())
    )
  }

  async requestResetPassword(email: string, redirectTo: string): Promise<void> {
    await call('requestResetPassword', () =>
      this.api.requestPasswordResetPost({ forgetPasswordPostRequest: { email, redirectTo } }, this.options())
    )
  }

  async resetPassword(newPassword: string, token: string): Promise<void> {
    await call('resetPassword', () =>
      this.api.resetPasswordPost({ resetPasswordPostRequest: { newPassword, token } }, this.options())
    )
  }

  async requestEmailVerification(email: string, callbackURL: string): Promise<void> {
    await call('requestEmailVerification', () =>
      this.api.sendVerificationEmailPost({ sendVerificationEmailPostRequest: { email, callbackURL } }, this.options())
    )
  }

  async verifyEmail(token: string, callbackURL?: string): Promise<void> {
    await call('verifyEmail', () => this.api.verifyEmailGet({ token, callbackURL }))
  }

  signupEmailPassword(
    email: string,
    password: string,
    name: string,
    callbackURL?: string
  ): Promise<AuthResponse | AuthActionRequiredResponse> {
    return withApiError(
      async () => {
        const { data } = await this.api.signUpEmailPost(
          { signUpEmailPostRequest: { email, password, name, callbackURL } },
          this.options()
        )
        const token = await this.sessionToken(data.token)
        if (token === null) return { action: AuthActionRequiredActions.ACTION_VERIFY_EMAIL }
        return { token, user: mapUser(data.user) }
      },
      { context: 'signupEmailPassword' }
    )
  }

  async validateCredentials(auth: Authentication, forceRefresh?: boolean): Promise<AuthResponse> {
    const data = await call('getSessionWithToken', () =>
      this.api.getSessionGet({ disableCookieCache: forceRefresh }, this.options(auth))
    )
    if (!data?.session) {
      throw new SessionError(OPENFORT_AUTH_ERROR_CODES.SESSION_EXPIRED, 'Session expired or revoked')
    }
    const { id, token, userId, expiresAt, createdAt, updatedAt } = data.session
    return { token, user: mapUser(data.user), session: { id, token, userId, expiresAt, createdAt, updatedAt } }
  }

  async logout(auth: Authentication): Promise<void> {
    // Logging out before initialization only clears a restored local session.
    if (!this.context.initialized) return
    await call('logout', () => this.api.signOutPost(undefined, this.options(auth)))
  }

  getUser(auth: Authentication) {
    return withApiError(
      async () => {
        const { data } = await this.context.clients.userApi.meV2(this.options(auth))
        return mapUser(data as unknown as User)
      },
      { context: 'getUser' }
    )
  }

  async linkOAuth(
    auth: Authentication,
    provider: OAuthProvider,
    redirectTo: string,
    options?: InitializeOAuthOptions
  ): Promise<string> {
    const linkSocialPostRequest = socialRequest(provider, redirectTo, options)
    const { url } = await call('linkOAuth', () =>
      this.api.linkSocialPost({ linkSocialPostRequest }, this.options(auth))
    )
    if (typeof window !== 'undefined' && !linkSocialPostRequest.disableRedirect && url) window.location.assign(url)
    return url || ''
  }

  unlinkOAuth(providerId: OAuthProvider, auth: Authentication) {
    return call('unlinkOAuth', () =>
      this.api.unlinkAccountPost({ unlinkAccountPostRequest: { providerId } }, this.options(auth))
    )
  }

  addEmail(newEmail: string, callbackURL: string, auth: Authentication) {
    return call('addEmail', () =>
      this.api.changeEmailPost({ changeEmailPostRequest: { newEmail, callbackURL } }, this.options(auth))
    )
  }

  unlinkWallet(walletAddress: string, chainId: number, auth: Authentication) {
    // Preserve the wire spelling used by existing clients.
    const linkSiweUnlinkPostRequest = { walletAddress, chaindId: chainId }
    return call('unlinkWallet', () => this.api.linkSiweUnlinkPost({ linkSiweUnlinkPostRequest }, this.options(auth)))
  }

  linkWallet(
    signature: string,
    message: string,
    walletClientType: string,
    connectorType: string,
    walletAddress: string,
    chainId: number,
    auth: Authentication
  ) {
    return call('linkWallet', () =>
      this.api.linkSiweVerifyPost(
        {
          siweVerifyPostRequest: { signature, message, walletAddress, chainId, walletClientType, connectorType },
        },
        this.options(auth)
      )
    )
  }

  async requestEmailOTP(email: string, type: 'sign-in' | 'email-verification'): Promise<void> {
    await call('requestEmailOTP', () =>
      this.api.emailOtpSendVerificationOtpPost(
        { emailOtpSendVerificationOtpPostRequest: { email, type } },
        this.options()
      )
    )
  }

  async verifyEmailOtp(email: string, otp: string): Promise<void> {
    await call('verifyEmailOtp', () =>
      this.api.emailOtpVerifyEmailPost({ emailOtpVerifyEmailPostRequest: { email, otp } }, this.options())
    )
  }

  loginWithEmailOTP(email: string, otp: string) {
    return this.login('loginWithEmailOTP', () =>
      this.api.signInEmailOtpPost({ signInEmailOtpPostRequest: { email, otp } }, this.options())
    )
  }

  async requestPhoneOtp(phoneNumber: string): Promise<void> {
    await call('requestPhoneOtp', () =>
      this.api.phoneNumberSendOtpPost({ phoneNumberSendOtpPostRequest: { phoneNumber } }, this.options())
    )
  }

  loginWithSMSOTP(phoneNumber: string, code: string) {
    return this.login('loginWithSMSOTP', () =>
      this.api.phoneNumberVerifyPost({ phoneNumberVerifyPostRequest: { code, phoneNumber } }, this.options())
    )
  }

  linkSMSOTP(phoneNumber: string, code: string, auth: Authentication) {
    return this.login('linkSMSOTP', () =>
      this.api.phoneNumberVerifyPost(
        { phoneNumberVerifyPostRequest: { code, phoneNumber, updatePhoneNumber: true } },
        { headers: { authorization: `Bearer ${auth.token}`, 'x-project-key': this.publishableKey } }
      )
    )
  }
}
