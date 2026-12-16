import type { StaticJsonRpcProvider } from '@ethersproject/providers'
import {
  AccountTypeEnum,
  type TransactionReceipt,
  type TransactionResponse,
  type TransactionType,
} from '../../types/types'
import { prepareAndSignAuthorization, serializeSignedAuthorization } from '../../utils/authorization'
import { backendCall, interactions, requestOptions, type SigningContext, signHash } from './backend'
import { isDelegatedTo } from './delegation'
import { JsonRpcError, RpcErrorCode } from './JsonRpcError'

type WalletSendCallsParams = SigningContext & {
  rpcProvider: StaticJsonRpcProvider
  params: any[]
}

// The signature endpoint holds the connection until the transaction reaches a
// terminal state on-chain, so it needs a budget sized to block inclusion under
// congestion rather than the client-wide default for request/response calls.
const SIGNATURE_CONFIRMATION_TIMEOUT_MS = 120_000

const convertToTransactionReceipt = (
  transaction: TransactionResponse
): TransactionReceipt<string, number, 'success' | 'reverted', TransactionType> => {
  const receipt = transaction.receipt
  const firstLog = receipt?.logs?.[0]

  return {
    blockHash: firstLog?.blockHash,
    blockNumber: receipt?.blockNumber?.toString(),
    contractAddress: undefined,
    cumulativeGasUsed: receipt?.gasUsed,
    effectiveGasPrice: receipt?.gasFee,
    from: undefined,
    gasUsed: receipt?.gasUsed,
    logs: receipt?.logs || [],
    logsBloom: undefined,
    status: transaction.status === 'succeeded' ? 'success' : 'reverted',
    to: receipt?.to,
    transactionHash: receipt?.transactionHash,
    transactionIndex: firstLog?.transactionIndex,
    type: 'eip1559',
    blobGasPrice: undefined,
    blobGasUsed: undefined,
    root: undefined,
  } as TransactionReceipt<string, number, 'success' | 'reverted', TransactionType>
}

/**
 * Whether the EOA is already delegated on-chain to the expected implementation.
 *
 * Checks the actual delegation target, not merely whether the account has code:
 * an EOA delegated to a *different* implementation must be re-authorized, or the
 * UserOp signature is validated by the wrong account code and reverts with an
 * `AA24 signature error`.
 *
 * Fails open (returns `false`, so the authorization is signed) when the on-chain
 * code cannot be read — re-delegating an already-delegated EOA is harmless,
 * whereas skipping a needed authorization reverts on-chain.
 *
 * @param rpcProvider - RPC provider to query the chain
 * @param address - EOA address to check
 * @param implementationAddress - The implementation the EOA should delegate to
 */
async function isDelegatedToImplementation(
  rpcProvider: StaticJsonRpcProvider,
  address: string,
  implementationAddress: string | undefined
): Promise<boolean> {
  try {
    const code = await rpcProvider.getCode(address)
    return isDelegatedTo(code, implementationAddress)
  } catch {
    return false
  }
}

export async function sendCallsSync(input: WalletSendCallsParams): Promise<{
  id: string
  receipt: TransactionReceipt<string, number, 'success' | 'reverted', TransactionType>
}> {
  const { params, signer, account, backendClient, rpcProvider, feeSponsorshipId } = input
  const policy = params[0]?.capabilities?.paymasterService?.policy ?? feeSponsorshipId
  let signedAuthorization: string | undefined

  if (account.accountType === AccountTypeEnum.DELEGATED_ACCOUNT) {
    const { implementationAddress, chainId } = account
    if (!implementationAddress) {
      throw new JsonRpcError(
        RpcErrorCode.INVALID_PARAMS,
        `Delegated account ${account.id} is missing an implementationAddress; cannot authorize its EIP-7702 delegation`
      )
    }
    if (chainId === undefined) {
      throw new JsonRpcError(
        RpcErrorCode.INVALID_PARAMS,
        `Delegated account ${account.id} is missing a chainId; cannot authorize its EIP-7702 delegation`
      )
    }

    // Parallelize RPC calls: check delegation status and fetch nonce simultaneously
    const [alreadyDelegated, nonce] = await Promise.all([
      isDelegatedToImplementation(rpcProvider, account.address, implementationAddress),
      rpcProvider.getTransactionCount(account.address),
    ])

    if (!alreadyDelegated) {
      // Account not yet delegated, create authorization using pre-fetched nonce
      const _signedAuthorization = await prepareAndSignAuthorization({
        signer,
        accountAddress: account.address,
        contractAddress: implementationAddress,
        chainId,
        nonce,
      })
      signedAuthorization = serializeSignedAuthorization(_signedAuthorization)
    }
  }
  const calls = interactions(params, 'wallet_sendCalls')
  const { transactionsApi } = backendClient
  let transaction = (await backendCall(() =>
    transactionsApi.createTransactionV2(
      {
        createTransactionRequestV2: {
          accountId: account.id,
          feeSponsorshipId: policy,
          authorization: signedAuthorization,
          chainId: account.chainId!,
          calls,
        },
      },
      requestOptions(input)
    )
  )) as TransactionResponse
  const { id, nextAction } = transaction
  if (transaction.receipt?.error?.reason) {
    throw new JsonRpcError(RpcErrorCode.TRANSACTION_REJECTED, transaction.receipt.error.reason)
  }
  if (nextAction?.type === 'sign_hash' && nextAction.hash) {
    const signature = await signHash(input, nextAction.hash)
    transaction = (await backendCall(() =>
      transactionsApi.submitTransactionSignatureV2(
        { id, submitTransactionSignatureRequestV2: { signature } },
        { timeout: SIGNATURE_CONFIRMATION_TIMEOUT_MS }
      )
    )) as TransactionResponse
  }
  if (transaction.status === 'reverted' || transaction.status === 'failed') {
    throw new JsonRpcError(RpcErrorCode.TRANSACTION_REJECTED, transaction.receipt?.error?.reason ?? '')
  }
  if (!transaction.receipt) {
    throw new JsonRpcError(RpcErrorCode.TRANSACTION_REJECTED, 'No transaction receipt received')
  }
  return { id, receipt: convertToTransactionReceipt(transaction) }
}
