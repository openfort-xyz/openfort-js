import type { SessionResponse } from '../../types/types'
import { backendCall, requestOptions, type SigningContext, signHash } from './backend'
import { JsonRpcError, RpcErrorCode } from './JsonRpcError'
import type { Hex } from './types'

export type RevokePermissionsRequestParams = {
  permissionContext: Hex
}

export async function revokeSession(
  input: SigningContext & { params: RevokePermissionsRequestParams[] }
): Promise<SessionResponse> {
  const { account, backendClient, feeSponsorshipId, params } = input
  const param = params[0]
  if (!param) {
    throw new JsonRpcError(RpcErrorCode.INVALID_PARAMS, 'wallet_revokePermissions requires a permissions object')
  }
  // `permissionContext` names the session being revoked. Without it there is
  // nothing to revoke on the backend, and fabricating an empty
  // `SessionResponse` would let a caller read `result.id` as a success
  // signal for a revocation that never happened.
  if (!param.permissionContext) {
    throw new JsonRpcError(
      RpcErrorCode.INVALID_PARAMS,
      'wallet_revokePermissions requires permissionContext to identify the session to revoke'
    )
  }
  const session = await backendCall(() =>
    backendClient.sessionsApi.revokeSession(
      {
        revokeSessionRequest: {
          address: param.permissionContext,
          chainId: account.chainId!,
          account: account.id,
          ...(feeSponsorshipId && { policy: feeSponsorshipId }),
        },
      },
      requestOptions(input)
    )
  )
  const hash = session?.nextAction?.payload?.signableHash
  if (!hash) return session

  const signature = await signHash(input, hash)
  const response = await backendClient.sessionsApi
    .signatureSession({
      id: session.id,
      signatureRequest: { signature },
    })
    .catch((error) => {
      throw new JsonRpcError(RpcErrorCode.TRANSACTION_REJECTED, error.message)
    })
  return response.data
}
