import type { StaticJsonRpcProvider } from '@ethersproject/providers'
import type { BackendApiClients } from '@openfort/openapi-clients'
import { Account } from '../../core/configuration/account'
import { Authentication } from '../../core/configuration/authentication'
import type { IStorage } from '../../storage/istorage'
import { AccountTypeEnum, type OpenfortEventMap, OpenfortEvents } from '../../types/types'
import { defaultChainRpcs } from '../../utils/chains'
import { numberToHex } from '../../utils/crypto'
import TypedEventEmitter from '../../utils/typedEventEmitter'
import type { EmbeddedSigner } from '../embedded'
import type { Signer } from '../isigner'
import { addEthereumChain } from './addEthereumChain'
import type { BackendContext, SigningContext } from './backend'
import { estimateGas } from './estimateGas'
import { getAssets } from './getAssets'
import { getCallStatus } from './getCallsStatus'
import { JsonRpcError, ProviderErrorCode, RpcErrorCode } from './JsonRpcError'
import { normalizeRpcErrorMessage } from './normalizeRpcError'
import { personalSign } from './personalSign'
import { registerSession } from './registerSession'
import { revokeSession } from './revokeSession'
import { sendCallsSync } from './sendCallSync'
import { signTypedDataV4 } from './signTypedDataV4'
import {
  type Provider,
  ProviderEvent,
  type ProviderEventMap,
  type RequestArguments,
  type RpcTransactionRequest,
} from './types'
import { parseTransactionRequest, prepareEOATransaction } from './walletHelpers'

type EvmProviderInput = {
  storage: IStorage
  ensureSigner: () => Promise<EmbeddedSigner>
  chains?: Record<number, string>
  backendApiClients: BackendApiClients
  openfortEventEmitter: TypedEventEmitter<OpenfortEventMap>
  feeSponsorshipId?: string
  validateAndRefreshSession: () => Promise<void>
}

const passthrough = new Set([
  'eth_gasPrice',
  'eth_getBalance',
  'eth_sendRawTransaction',
  'eth_getCode',
  'eth_getStorageAt',
  'eth_call',
  'eth_blockNumber',
  'eth_getBlockByHash',
  'eth_getBlockByNumber',
  'eth_getTransactionByHash',
  'eth_getTransactionReceipt',
  'eth_getTransactionCount',
])

function unsupported(method: string): never {
  throw new JsonRpcError(ProviderErrorCode.UNSUPPORTED_METHOD, `${method}: Method not supported`)
}

function unauthorized(): never {
  throw new JsonRpcError(ProviderErrorCode.UNAUTHORIZED, 'Unauthorized - call eth_requestAccounts first')
}

export class EvmProvider implements Provider {
  readonly #options: EvmProviderInput
  readonly #eventEmitter = new TypedEventEmitter<ProviderEventMap>()
  #rpcProvider: StaticJsonRpcProvider | null = null
  #feeSponsorshipId?: string
  public readonly isOpenfort: boolean = true

  constructor(options: EvmProviderInput) {
    this.#options = options
    this.#feeSponsorshipId = options.feeSponsorshipId
    options.openfortEventEmitter.on(OpenfortEvents.ON_LOGOUT, () => {
      this.#rpcProvider = null
      this.#eventEmitter.emit(ProviderEvent.DISCONNECT, { code: 4900, message: 'Disconnected' })
      this.#eventEmitter.emit(ProviderEvent.ACCOUNTS_CHANGED, [])
    })
    options.openfortEventEmitter.on(OpenfortEvents.ON_SWITCH_ACCOUNT, (address) => {
      this.#eventEmitter.emit(ProviderEvent.ACCOUNTS_CHANGED, [address])
    })
  }

  public updateFeeSponsorship(newFeeSponsorshipId: string) {
    this.#feeSponsorshipId = newFeeSponsorshipId
  }

  #resolveRpcUrl(chainId: number): string {
    const rpcUrl = this.#options.chains?.[chainId] ?? defaultChainRpcs[chainId]
    if (!rpcUrl) {
      throw new JsonRpcError(
        RpcErrorCode.INVALID_PARAMS,
        `No RPC URL configured for chain ${chainId}. Pass one via getEthereumProvider({ chains: { ${chainId}: '<rpc-url>' } }).`
      )
    }
    return rpcUrl
  }

  async getRpcProvider(): Promise<StaticJsonRpcProvider> {
    if (!this.#rpcProvider) {
      const account = await Account.fromStorage(this.#options.storage)
      // EOAs without a chain default to the first configured endpoint or Base.
      const chainId =
        account?.chainId || (this.#options.chains ? Number(Object.keys(this.#options.chains)[0]) : undefined) || 8453

      const rpcUrl = this.#resolveRpcUrl(chainId)
      const { StaticJsonRpcProvider } = await import('@ethersproject/providers')
      this.#rpcProvider = new StaticJsonRpcProvider(rpcUrl)
    }
    return this.#rpcProvider
  }

  async #chainId() {
    const { chainId } = await (await this.getRpcProvider()).detectNetwork()
    return numberToHex(chainId)
  }

  async #account(unsupportedForEOA?: string) {
    const account = await Account.fromStorage(this.#options.storage)
    if (unsupportedForEOA && account?.accountType === AccountTypeEnum.EOA) unsupported(unsupportedForEOA)
    return account
  }

  async #session(account: Account | null, authentication: Authentication | null): Promise<BackendContext> {
    if (!account || !authentication) unauthorized()
    await this.#options.validateAndRefreshSession()
    return {
      account,
      authentication,
      backendClient: this.#options.backendApiClients,
      feeSponsorshipId: this.#feeSponsorshipId,
    }
  }

  async #read(unsupportedForEOA?: string) {
    const account = await this.#account(unsupportedForEOA)
    return this.#session(account, await Authentication.fromStorage(this.#options.storage))
  }

  async #permissions(unsupportedForEOA?: string): Promise<SigningContext> {
    const account = await this.#account(unsupportedForEOA)
    const signer = await this.#options.ensureSigner()
    const authentication = await Authentication.fromStorage(this.#options.storage)
    return { ...(await this.#session(account, authentication)), signer }
  }

  async #signTransaction(
    transaction: RpcTransactionRequest | undefined,
    signer: Signer,
    rpc: StaticJsonRpcProvider,
    refresh: boolean
  ) {
    const { chainId } = await rpc.detectNetwork()
    if (!transaction) {
      throw new JsonRpcError(RpcErrorCode.INVALID_PARAMS, 'eth_signTransaction requires a transaction object')
    }
    if (!transaction.chainId) transaction.chainId = chainId.toString()

    const { gas, ...rest } = parseTransactionRequest(transaction)
    const types: Record<string, number> = { legacy: 0, eip2930: 1, eip1559: 2 }
    const tx = {
      ...rest,
      gasLimit: gas,
      to: rest.to ?? undefined,
      type: rest.type && types[rest.type],
    } as any
    const { serialize } = await import('@ethersproject/transactions')
    const { keccak256 } = await import('@ethersproject/keccak256')
    const digest = keccak256(serialize(tx))
    if (refresh) await this.#options.validateAndRefreshSession()
    const signature = await signer.sign(digest, false, false)
    const { splitSignature } = await import('@ethersproject/bytes')
    return serialize(tx, splitSignature(signature))
  }

  async #send({ method, params }: RequestArguments) {
    const [account, signer, authentication] = await Promise.all([
      this.#account(),
      this.#options.ensureSigner(),
      Authentication.fromStorage(this.#options.storage),
    ])
    const isEOA = account?.accountType === AccountTypeEnum.EOA
    // Error precedence differs for unsupported EOA calls and raw transactions.
    if (isEOA && method === 'wallet_sendCalls') unsupported(method)
    if (isEOA && authentication && method === 'eth_sendRawTransactionSync') unsupported(method)
    const session = await this.#session(account, authentication)

    if (isEOA) {
      const rpc = await this.getRpcProvider()
      const tx = await prepareEOATransaction(params?.[0], rpc, session.account.address)
      const signed = await this.#signTransaction(tx, signer, rpc, false)
      return rpc.send('eth_sendRawTransaction', [signed])
    }

    const calls = method === 'wallet_sendCalls' && params ? params[0].calls : params || []
    const result = await sendCallsSync({ ...session, signer, params: calls, rpcProvider: await this.getRpcProvider() })
    if (method === 'wallet_sendCalls') return result.id
    return method === 'eth_sendTransaction' ? result.receipt.transactionHash : result
  }

  async #typedData({ method, params }: RequestArguments) {
    const account = await this.#account()
    const signer = await this.#options.ensureSigner()
    if (!account) unauthorized()
    await this.#options.validateAndRefreshSession()
    return signTypedDataV4({
      method,
      params: params || [],
      signer,
      account,
      implementationType: (account.implementationType || account.type)!,
      rpcProvider: await this.getRpcProvider(),
      eventEmitter: this.#options.openfortEventEmitter,
    })
  }

  async #switchChain({ params }: RequestArguments) {
    const signer = await this.#options.ensureSigner()
    if (!Array.isArray(params) || !params.length) {
      throw new JsonRpcError(RpcErrorCode.INVALID_PARAMS, 'Invalid parameters for wallet_switchEthereumChain')
    }
    await this.#options.validateAndRefreshSession()
    const chainId = parseInt(params[0].chainId, 16)
    const rpcUrl = this.#resolveRpcUrl(chainId)
    try {
      await signer.switchChain({ chainId })
      const { StaticJsonRpcProvider } = await import('@ethersproject/providers')
      this.#rpcProvider = new StaticJsonRpcProvider(rpcUrl)
      this.#eventEmitter.emit(ProviderEvent.CHAIN_CHANGED, numberToHex(chainId))
    } catch (error) {
      throw new JsonRpcError(RpcErrorCode.INTERNAL_ERROR, `Failed to switch chain: ${(error as Error).message}`)
    }
    return null
  }

  readonly #methods = new Map(
    Object.entries<(request: RequestArguments) => Promise<unknown>>({
      eth_accounts: async () => {
        const account = await this.#account()
        return account ? [account.address] : []
      },
      eth_requestAccounts: async () => {
        const account = await this.#account()
        if (!account) {
          throw new JsonRpcError(
            ProviderErrorCode.UNAUTHORIZED,
            'Unauthorized - must be authenticated and configured with a signer.'
          )
        }
        this.#eventEmitter.emit(ProviderEvent.ACCOUNTS_CONNECT, { chainId: await this.#chainId() })
        return [account.address]
      },
      eth_chainId: () => this.#chainId(),
      eth_signTransaction: async ({ params }) => {
        const account = await this.#account()
        const signer = await this.#options.ensureSigner()
        const auth = await Authentication.fromStorage(this.#options.storage)
        if (!account || !auth) unauthorized()
        return this.#signTransaction(params?.[0], signer, await this.getRpcProvider(), true)
      },
      eth_sendTransaction: (request) => this.#send(request),
      eth_sendRawTransactionSync: (request) => this.#send(request),
      eth_estimateGas: async ({ params }) => estimateGas({ ...(await this.#read()), params: params || [] }),
      eth_signTypedData: (request) => this.#typedData(request),
      eth_signTypedData_v4: (request) => this.#typedData(request),
      personal_sign: async ({ params }) => {
        const account = await this.#account()
        if (!account) unauthorized()
        const signer = await this.#options.ensureSigner()
        await this.#options.validateAndRefreshSession()
        return personalSign({ params: params || [], signer, account, eventEmitter: this.#options.openfortEventEmitter })
      },
      wallet_switchEthereumChain: (request) => this.#switchChain(request),
      wallet_addEthereumChain: async ({ params }) =>
        addEthereumChain({ params: params || [], rpcProvider: await this.getRpcProvider() }),
      wallet_showCallsStatus: async () => null,
      wallet_getCallsStatus: async ({ method, params }) =>
        getCallStatus({ ...(await this.#read(method)), params: params || [] }),
      wallet_sendCalls: (request) => this.#send(request),
      wallet_grantPermissions: async ({ method, params }) =>
        registerSession({ ...(await this.#permissions(method)), params: params || [] }),
      wallet_revokePermissions: async ({ params }) =>
        revokeSession({ ...(await this.#permissions()), params: params || [] }),
      wallet_getAssets: async ({ params }) => getAssets({ ...(await this.#read()), params: params?.[0] }),
      wallet_getCapabilities: async ({ method }) => {
        await this.#account(method)
        return {
          [await this.#chainId()]: {
            permissions: {
              supported: true,
              signerTypes: ['account', 'key'],
              keyTypes: ['secp256k1'],
              permissionTypes: ['contract-calls'],
            },
            paymasterService: { supported: true },
            atomicBatch: { supported: true },
          },
        }
      },
    })
  )

  public async request(request: RequestArguments): Promise<any> {
    try {
      const { method, params } = request
      if (passthrough.has(method)) return await (await this.getRpcProvider()).send(method, params || [])
      const run = this.#methods.get(method)
      if (!run) unsupported(method)
      return await run(request)
    } catch (error: unknown) {
      if (error instanceof JsonRpcError) {
        throw error
      }
      if (error instanceof Error) {
        throw new JsonRpcError(RpcErrorCode.INTERNAL_ERROR, normalizeRpcErrorMessage(error.message))
      }

      throw new JsonRpcError(RpcErrorCode.INTERNAL_ERROR, 'Internal error')
    }
  }

  public on<E extends keyof ProviderEventMap>(event: E, listener: (...args: ProviderEventMap[E]) => void): void {
    this.#eventEmitter.on(event, listener)
  }

  public removeListener<E extends keyof ProviderEventMap>(
    event: E,
    listener: (...args: ProviderEventMap[E]) => void
  ): void {
    this.#eventEmitter.off(event, listener)
  }
}
