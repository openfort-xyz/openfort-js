import type { EstimateTransactionGasResult } from '../../types/types'
import { type BackendContext, backendCall, interactions, requestOptions } from './backend'

export async function estimateGas(input: BackendContext & { params: any[] }): Promise<`0x${string}`> {
  const { backendClient, account, params, feeSponsorshipId } = input
  const calls = interactions(params, 'eth_estimateGas')
  const result = await backendCall(() =>
    backendClient.transactionsApi.estimateTransactionV2(
      { createTransactionRequestV2: { accountId: account.id, feeSponsorshipId, chainId: account.chainId!, calls } },
      requestOptions(input)
    )
  )
  return (result as EstimateTransactionGasResult).gas as `0x${string}`
}
