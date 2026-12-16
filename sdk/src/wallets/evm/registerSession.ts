import type { CreateSessionRequest } from '@openfort/openapi-clients/dist/backend'
import type { SessionResponse } from '../../types/types'
import { backendCall, requestOptions, type SigningContext, signHash, transactionParams } from './backend'
import { JsonRpcError, RpcErrorCode } from './JsonRpcError'
import type { GrantPermissionsParameters, GrantPermissionsReturnType } from './sessionTypes'

function sessionRequest(input: SigningContext, param?: GrantPermissionsParameters): CreateSessionRequest {
  const { account, feeSponsorshipId } = input
  if (!param) {
    throw new Error('wallet_grantPermissions requires a permissions object')
  }
  const now = Math.floor(Date.now() / 1000)
  const expiry = Math.floor(new Date(Date.now() + param.expiry * 1000).getTime() / 1000)
  const formattedPermissions = param.permissions.map(({ type, data, policies }) => {
    if (type === 'native-token-transfer' || type === 'rate-limit' || type === 'gas-limit') {
      throw new Error(`${type} permission is not supported with this account implementation.`)
    }
    return {
      type: typeof type === 'string' ? type : type.custom,
      data,
      policies: policies?.map((policy) => {
        if (policy.type === 'token-allowance' || policy.type === 'gas-limit' || policy.type === 'rate-limit') {
          throw new Error(`${policy.type} policy is not supported with this account implementation.`)
        }
        return { data: policy.data, type: policy.type.custom }
      }),
    }
  })
  const whitelist = formattedPermissions
    .filter(
      (p) =>
        p.type === 'contract-call' ||
        p.type === 'erc20-token-transfer' ||
        p.type === 'erc721-token-transfer' ||
        p.type === 'erc1155-token-transfer'
    )
    .map((p) => (p.data as { address: `0x${string}` }).address)

  const limit = (
    formattedPermissions[0]?.policies?.find((p) => p.type === 'call-limit')?.data as { limit: number } | undefined
  )?.limit

  let sessionAddress: string | undefined

  if ('signer' in param && param.signer) {
    if (param.signer.type === 'keys') {
      throw new Error('Multi-key signers are not supported for session creation')
    }

    if (param.signer.type === 'key' || param.signer.type === 'account') {
      sessionAddress = param.signer.data.id
    }
  } else if ('account' in param && param.account) {
    sessionAddress = param.account
  }

  if (!sessionAddress) {
    throw new Error('Failed to request permissions - missing session address')
  }

  return {
    address: sessionAddress,
    chainId: account.chainId!,
    validAfter: now,
    validUntil: expiry,
    optimistic: false,
    whitelist,
    account: account.id,
    ...(feeSponsorshipId && { policy: feeSponsorshipId }),
    ...(limit && { limit }),
  }
}

function formatGrant(result: SessionResponse): GrantPermissionsReturnType {
  return {
    expiry: result.validUntil ? Number(result.validUntil) : 0,
    grantedPermissions: result.whitelist
      ? result.whitelist.map((address) => ({
          type: 'contract-call',
          data: {
            address: address as `0x${string}`,
            calls: [],
          },
          policies: [
            {
              data: {
                limit: result.limit,
              },
              type: { custom: 'usage-limit' },
            },
          ],
        }))
      : [],
    permissionsContext: result.id,
  }
}

export async function registerSession(
  input: SigningContext & { params: GrantPermissionsParameters[] }
): Promise<GrantPermissionsReturnType> {
  const createSessionRequest = transactionParams(() => sessionRequest(input, input.params[0]))
  const { sessionsApi } = input.backendClient
  const session = await backendCall(() => sessionsApi.createSession({ createSessionRequest }, requestOptions(input)))
  const hash = session?.nextAction?.payload?.signableHash
  if (hash) {
    const signature = await signHash(input, hash)
    const signed = await backendCall(() =>
      sessionsApi.signatureSession({
        id: session.id,
        signatureRequest: { signature },
      })
    )
    return formatGrant(signed)
  }
  if (session.isActive === false) {
    throw new JsonRpcError(RpcErrorCode.TRANSACTION_REJECTED, 'Failed to grant permissions')
  }
  return formatGrant(session)
}
