import { Openfort, OpenfortError, type OpenfortSDKConfiguration } from '@openfort/openfort-js'

const pending = new Map<string, (token: string) => void>()
let client: Openfort

declare global {
  interface Window {
    callFunction: (jsonData: string) => void
    requestAccessToken: () => Promise<string>
    onAccessTokenReceived: (requestId: string, token: string) => void
    ue?: { jsconnector?: { sendtogame(message: string): void } }
    Unity?: { call(message: string): void }
    unityWebView?: { sendMessage(object: string, message: string): void }
  }
}

declare function blu_event(event: string, data: string): void
declare function UnityPostMessage(message: string): void

const callbackToGame = (data: object) => {
  const message = JSON.stringify(data)

  if (typeof window.ue !== 'undefined') {
    if (typeof window.ue.jsconnector === 'undefined') {
      console.error('Unreal JSConnector not defined')
    } else {
      window.ue.jsconnector.sendtogame(message)
    }
  } else if (typeof blu_event !== 'undefined') {
    blu_event('sendtogame', message)
  } else if (typeof UnityPostMessage !== 'undefined') {
    UnityPostMessage(message)
  } else if (typeof window.parent.unityWebView !== 'undefined') {
    window.parent.unityWebView.sendMessage('WebViewObject', message)
  } else if (typeof window.Unity !== 'undefined') {
    window.Unity.call(message)
  } else {
    console.error('No available game callbacks to call from OpenfortSDK platform-bridge')
  }
}

window.requestAccessToken = () =>
  new Promise((resolve) => {
    const requestId = Date.now() + Math.random()
    pending.set(String(requestId), resolve)
    callbackToGame({ responseFor: 'setThirdPartyToken', requestId, success: true })
  })

window.onAccessTokenReceived = (requestId, token) => {
  const id = String(requestId)
  pending.get(id)?.(token)
  pending.delete(id)
}

function init(request: Record<string, any>): undefined {
  if (client) return
  const configuration: OpenfortSDKConfiguration = {
    baseConfiguration: {
      publishableKey: request.publishableKey,
      nativeAppIdentifier: request.nativeAppIdentifier,
    },
    shieldConfiguration: request.shieldPublishableKey
      ? {
          shieldPublishableKey: request.shieldPublishableKey,
          debug: request.shieldDebug ?? false,
        }
      : undefined,
    thirdPartyAuth: request.thirdPartyAuth?.provider
      ? {
          provider: request.thirdPartyAuth.provider,
          getAccessToken: () => window.requestAccessToken(),
        }
      : undefined,
    overrides: {
      backendUrl: request?.backendUrl ?? 'https://api.openfort.io',
      iframeUrl: request?.iframeUrl,
      shieldUrl: request?.shieldUrl ?? 'https://shield.openfort.io',
    },
  }
  client = new Openfort(configuration)
}

type Command = (data: string) => object | undefined | Promise<object>

// Commands with no arguments can arrive without a JSON payload.
function withData(run: (request: Record<string, any>) => ReturnType<Command>): Command {
  return (data) => run(JSON.parse(data))
}
const result = async (value: Promise<unknown>) => ({ result: await value })
const done = async (value: Promise<unknown>) => {
  await value
  return {}
}

const commands: Record<string, Command> = {
  init: withData(init),
  initOAuth: withData(({ provider, redirectTo, options }) =>
    result(client.auth.initOAuth({ provider, redirectTo, options }))
  ),
  logout: () => done(client.auth.logout()),
  initLinkOAuth: withData(({ provider, redirectTo, options }) =>
    result(client.auth.initLinkOAuth({ provider, redirectTo, options }))
  ),
  unlinkOAuth: withData(({ provider }) => client.auth.unlinkOAuth({ provider })),
  initSiwe: withData(({ address }) => client.auth.initSiwe({ address })),
  loginWithSiwe: withData(({ signature, message, walletClientType, connectorType, address }) =>
    client.auth.loginWithSiwe({ signature, message, walletClientType, connectorType, address })
  ),
  initLinkSiwe: withData(({ address }) => client.auth.initLinkSiwe({ address })),
  linkWithSiwe: withData(({ signature, message, walletClientType, connectorType, address, chainId }) =>
    client.auth.linkWithSiwe({ signature, message, walletClientType, connectorType, address, chainId })
  ),
  unlinkWallet: withData(({ address, chainId }) => client.auth.unlinkWallet({ address, chainId })),
  storeCredentials: withData(({ token, userId }) => done(client.auth.storeCredentials({ token, userId }))),
  sendSignatureTransactionIntentRequest: withData((request) =>
    client.proxy.sendTransactionSignatureRequest(
      request.transactionId ?? request.transactionIntentId,
      request.hash ?? request.userOperationHash,
      request.signature,
      request.optimistic
    )
  ),
  signMessage: withData((request) => result(client.embeddedWallet.signMessage(request.message, request.options))),
  signTypedData: withData((request) =>
    result(client.embeddedWallet.signTypedData(request.domain, request.types, request.value))
  ),
  getEmbeddedState: () => result(client.embeddedWallet.getEmbeddedState()),
  validateAndRefreshToken: withData((request) => done(client.validateAndRefreshToken(request.forceRefresh))),
  createEmbeddedWallet: withData(({ chainType, accountType, recoveryParams, chainId }) =>
    client.embeddedWallet.create({ chainType, accountType, recoveryParams, chainId })
  ),
  recoverEmbeddedWallet: withData((request) =>
    client.embeddedWallet.recover({
      account: request.account ?? request.accountAddress,
      recoveryParams: request.recoveryParams,
    })
  ),
  getWallet: () => client.embeddedWallet.get(),
  listWallets: withData((request) => client.embeddedWallet.list({ ...request })),
  configureEmbeddedWallet: withData(({ chainId, recoveryParams, accountType, chainType }) =>
    client.embeddedWallet.configure({ chainId, recoveryParams, accountType, chainType })
  ),
  requestResetPassword: withData(({ email, redirectUrl }) =>
    done(client.auth.requestResetPassword({ email, redirectUrl }))
  ),
  resetPassword: withData(({ password, token }) => done(client.auth.resetPassword({ password, token }))),
  requestEmailVerification: withData(({ email, redirectUrl }) =>
    done(client.auth.requestEmailVerification({ email, redirectUrl }))
  ),
  verifyEmail: withData(({ token, callbackURL }) => done(client.auth.verifyEmail({ token, callbackURL }))),
  logInWithEmailPassword: withData(({ email, password }) => client.auth.logInWithEmailPassword({ email, password })),
  signUpGuest: () => client.auth.signUpGuest(),
  signUpWithEmailPassword: withData(({ email, password, name, callbackURL }) =>
    client.auth.signUpWithEmailPassword({ email, password, name, callbackURL })
  ),
  logInWithIdToken: withData(({ provider, token }) => client.auth.logInWithIdToken({ provider, token })),
  requestEmailOtp: withData(({ email }) => done(client.auth.requestEmailOtp({ email }))),
  logInWithEmailOtp: withData(({ email, otp }) => client.auth.logInWithEmailOtp({ email, otp })),
  verifyEmailOtp: withData(({ email, otp }) => done(client.auth.verifyEmailOtp({ email, otp }))),
  requestPhoneOtp: withData(({ phoneNumber }) => done(client.auth.requestPhoneOtp({ phoneNumber }))),
  logInWithPhoneOtp: withData(({ phoneNumber, otp }) => client.auth.logInWithPhoneOtp({ phoneNumber, otp })),
  linkPhoneOtp: withData(({ phoneNumber, otp }) => client.auth.linkPhoneOtp({ phoneNumber, otp })),
  addEmail: withData(({ email, callbackURL }) => client.auth.addEmail({ email, callbackURL })),
  getAccessToken: () => result(client.getAccessToken()),
  getUser: () => client.user.get(),
  getEthereumProvider: () => client.embeddedWallet.getEthereumProvider(),
}

window.callFunction = async (jsonData) => {
  let responseFor = null
  let requestId = null
  try {
    const message = JSON.parse(jsonData)
    responseFor = message.fxName
    requestId = message.requestId
    if (responseFor === 'setThirdPartyToken') {
      window.onAccessTokenReceived(requestId, JSON.parse(message.data).token)
      return
    }
    if (typeof responseFor !== 'string' || !Object.hasOwn(commands, responseFor)) return
    const reply = await commands[responseFor](message.data)
    const envelope = { responseFor, requestId, success: true }
    if (responseFor === 'initLinkSiwe' || responseFor === 'linkWithSiwe' || responseFor === 'unlinkWallet') {
      callbackToGame({ ...reply, ...envelope })
    } else {
      callbackToGame({ ...envelope, ...reply })
    }
  } catch (error: any) {
    callbackToGame({
      responseFor,
      requestId,
      success: false,
      error: error.message,
      errorCode: error instanceof OpenfortError ? error.error : null,
    })
  }
}

const loaded = () => callbackToGame({ responseFor: 'init', requestId: '1', success: true })
if (document.readyState === 'complete') loaded()
else window.addEventListener('load', loaded)
