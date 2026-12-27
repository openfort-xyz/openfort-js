import type { PasskeyEnv, RecoveryMethod } from '../types/types'

export interface MessagePoster {
  postMessage(message: string): void
}

export interface PasskeyDetails {
  id?: string
  env?: PasskeyEnv
  key?: string // base64url-encoded key material
}

interface IframeAuthentication {
  auth: 'openfort'
  authProvider?: string
  token?: string
  tokenType?: string
  encryptionSession?: string
}

export interface RequestConfiguration {
  token?: string
  cookieSession?: boolean
  thirdPartyProvider?: string
  thirdPartyTokenType?: string
  publishableKey: string
  openfortURL: string
  shieldAuthentication: IframeAuthentication
  shieldAPIKey: string
  shieldURL: string
  encryptionKey?: string
  appNativeIdentifier?: string
}

export interface AccountRequest {
  uuid: string
  recovery: IframeAuthentication
  publishableKey: string
  shieldAPIKey: string
  accessToken: string | null
  cookieSession?: boolean
  encryptionKey: string | null
  encryptionSession: string | null
  passkey: PasskeyDetails | null
  openfortURL: string
  shieldURL: string
  thirdPartyProvider: string | null
  thirdPartyTokenType: string | null
  nativeAppIdentifier: string | null
  playerID: string
}

interface NewAccountRequest extends AccountRequest {
  accountType: string
  chainType: string
  chainId: number | null
}

interface ConfiguredRequest {
  uuid: string
  requestConfiguration: RequestConfiguration
}

export interface IframeRequests {
  create: NewAccountRequest & { action: 'create' }
  import: NewAccountRequest & { action: 'import'; privateKey: string }
  recover: AccountRequest & { action: 'recover'; account: string }
  sign: ConfiguredRequest & {
    action: 'sign'
    message: string | Uint8Array
    requireArrayify?: boolean
    requireHash?: boolean
    chainType?: string
  }
  switchChain: ConfiguredRequest & { action: 'switch-chain'; chainId: number }
  export: ConfiguredRequest & { action: 'export' }
  setRecoveryMethod: ConfiguredRequest & {
    action: 'set-recovery-method'
    recoveryMethod: RecoveryMethod
    recoveryPassword?: string
    encryptionSession?: string
    passkeyKey?: string
    passkeyId?: string
  }
  getCurrentDevice: { uuid: string; action: 'get-current-device'; playerID: string }
  logout: { uuid: string }
}

interface Response<Action extends string> {
  uuid: string
  success: true
  action: Action
  version?: string | null
}

interface AccountResponse<Action extends string> extends Response<Action> {
  account: string
  deviceID: string
  address: string | null
}

export interface IframeResponses {
  create: AccountResponse<'created'>
  import: AccountResponse<'imported'>
  recover: AccountResponse<'recovered'>
  sign: Response<'signed'> & { signature: string }
  switchChain: Response<'chain-switched'> & {
    deviceID: string
    accountType: string | null
    chainId: number | null
    address: string | null
    ownerAddress: string | null
    account: string | null
  }
  export: Response<'export'> & { key: string }
  setRecoveryMethod: Response<'set-recovery-method'>
  getCurrentDevice: Response<'current-device'> & {
    deviceID: string | null
    accountType: string | null
    chainId: number | null
    address: string | null
  }
  logout: Response<'logged-out'>
}
