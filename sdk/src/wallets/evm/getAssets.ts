import { type BackendContext, backendCall, requestOptions } from './backend'
import { RpcErrorCode } from './JsonRpcError'
import type { Hex } from './types'

// EIP-7811 wallet_getAssets RPC request parameters
type AssetType = 'native' | 'erc20' | (string & Record<string, never>)
type AddressOrNative = string | 'native'

type WalletGetAssetsParameters = {
  account: string
  chainFilter?: readonly Hex[] | undefined
  assetFilter?:
    | {
        [chainId: Hex]: readonly {
          address: AddressOrNative
          type: AssetType
        }[]
      }
    | undefined
  assetTypeFilter?: readonly AssetType[] | undefined
}

// EIP-7811 wallet_getAssets RPC response
type Asset = {
  address: AddressOrNative
  balance: Hex
  type: AssetType
  metadata?: any
}

type WalletGetAssetsReturnType = {
  [chainId: Hex]: readonly Asset[]
}

export async function getAssets(
  input: BackendContext & { params?: WalletGetAssetsParameters }
): Promise<WalletGetAssetsReturnType> {
  const { account, params, backendClient } = input
  const response = await backendCall(
    () =>
      backendClient.rpcApi.handleRpcRequest(
        {
          jsonRpcRequest: {
            method: 'wallet_getAssets',
            params: {
              account: account.address,
              chainFilter: params?.chainFilter,
              assetFilter: params?.assetFilter,
              assetTypeFilter: params?.assetTypeFilter,
            },
            id: 1,
            jsonrpc: '2.0',
          },
        },
        requestOptions(input)
      ),
    RpcErrorCode.INTERNAL_ERROR
  )
  return response.result
}
