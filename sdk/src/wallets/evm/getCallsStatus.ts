import type { TransactionResponse } from '../../types/types'
import { type BackendContext, backendCall, requestOptions } from './backend'
import { JsonRpcError, RpcErrorCode } from './JsonRpcError'

type GetCallsStatusReturnType = {
  status: 'PENDING' | 'CONFIRMED'
  receipts?: {
    logs: { address: `0x${string}`; data: `0x${string}`; topics: `0x${string}`[] }[]
    status: 'success' | 'reverted'
    blockHash: `0x${string}`
    blockNumber: bigint
    gasUsed: bigint
    transactionHash: `0x${string}`
  }[]
}

export async function getCallStatus(input: BackendContext & { params: string[] }): Promise<GetCallsStatusReturnType> {
  const id = input.params[0]
  if (!id) {
    throw new JsonRpcError(RpcErrorCode.INVALID_PARAMS, 'wallet_getCallsStatus requires a bundle identifier')
  }
  // The backend only includes receipt logs when explicitly expanded.
  const transactionIntent = (await backendCall(() =>
    input.backendClient.transactionsApi.getTransactionV2({ id, expand: ['logs'] }, requestOptions(input))
  )) as TransactionResponse

  return {
    status: !transactionIntent.receipt ? 'PENDING' : 'CONFIRMED',
    receipts: transactionIntent.receipt
      ? [
          {
            status: transactionIntent.status === 'succeeded' ? ('success' as const) : ('reverted' as const),
            logs:
              transactionIntent.receipt.logs?.map((log) => ({
                address: log.address as `0x${string}`,
                data: log.data as `0x${string}`,
                topics: log.topics as `0x${string}`[],
              })) || [],
            blockHash: (transactionIntent.receipt.transactionHash as `0x${string}`) || '',
            blockNumber: BigInt(transactionIntent.receipt.blockNumber || 0),
            gasUsed: BigInt(transactionIntent.receipt.gasUsed || 0),
            transactionHash: (transactionIntent.receipt.transactionHash as `0x${string}`) || '',
          },
        ]
      : undefined,
  }
}
