import type { BackendApiClients } from '@openfort/openapi-clients'
import type { Account } from '../../core/configuration/account'
import { type Authentication, authHeaders } from '../../core/configuration/authentication'
import { withApiError } from '../../core/errors/withApiError'
import { AccountTypeEnum, type Interaction } from '../../types/types'
import type { Signer } from '../isigner'
import { JsonRpcError, RpcErrorCode } from './JsonRpcError'

export interface BackendContext {
  backendClient: BackendApiClients
  account: Account
  authentication: Authentication
  feeSponsorshipId?: string
}

export interface SigningContext extends BackendContext {
  signer: Signer
}

export function requestOptions({ backendClient, authentication }: BackendContext) {
  return { headers: authHeaders(authentication, String(backendClient.config.backend.accessToken)) }
}

export async function backendCall<T>(
  call: () => Promise<{ data: T }>,
  code = RpcErrorCode.TRANSACTION_REJECTED
): Promise<T> {
  try {
    return (await withApiError(call, { context: 'operation' })).data
  } catch (error) {
    throw new JsonRpcError(code, (error as Error).message)
  }
}

export function signHash({ signer, account }: SigningContext, hash: string) {
  // Delegated accounts sign the raw EIP-7702 digest without the EIP-191 prefix.
  return account.accountType === AccountTypeEnum.DELEGATED_ACCOUNT ? signer.sign(hash, false, false) : signer.sign(hash)
}

// The provider reports malformed transaction and grant inputs as a rejected
// transaction. Validate before withApiError so these stay out of telemetry.
export function transactionParams<T>(build: () => T): T {
  try {
    return build()
  } catch (error) {
    throw new JsonRpcError(RpcErrorCode.TRANSACTION_REJECTED, (error as Error).message)
  }
}

type RawCall = { data?: `0x${string}`; to?: `0x${string}`; value?: bigint }

export function interactions(calls: RawCall[], method: string): Interaction[] {
  return transactionParams(() =>
    calls.map((call) => {
      if (!call.to) {
        throw new Error(`${method} requires a "to" field`)
      }
      return {
        to: String(call.to),
        data: call.data ? String(call.data) : undefined,
        value: call.value ? String(call.value) : undefined,
      }
    })
  )
}
