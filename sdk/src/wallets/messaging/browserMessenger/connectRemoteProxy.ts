import { randomUUID } from '../../../utils/crypto'
import CallOptions from './CallOptions'
import { deserializeError } from './errorSerialization'
import { isReplyMessage } from './guards'
import type Messenger from './messengers/Messenger'
import namespace from './namespace'
import PenpalError from './PenpalError'
import type { CallMessage, Log, Message, MethodPath, Methods, RemoteProxy } from './types'

type ReplyHandler = {
  methodPath: MethodPath
  resolve: (value: unknown) => void
  reject: (reason: unknown) => void
  timeoutId?: ReturnType<typeof setTimeout>
}

// The iframe exposes a flat set of methods. Hide 'then' so resolving a
// promise with this proxy cannot accidentally send an RPC.
const createRemoteProxy = (invoke: (path: MethodPath, args: unknown[]) => Promise<unknown>): Methods =>
  new Proxy(Object.create(null), {
    get: (_, method: string) => (method === 'then' ? undefined : (...args: unknown[]) => invoke([method], args)),
  })

const getDestroyedConnectionMethodCallError = (methodPath: MethodPath) =>
  new PenpalError('CONNECTION_DESTROYED', `Method call ${methodPath.join('.')}() failed due to destroyed connection`)

/**
 * Creates a proxy. When methods are called on the proxy, a "call" message will
 * be sent to the remote, the remote's corresponding method will be
 * executed, and the method's return value will be returned via a message.
 */
const connectRemoteProxy = <TMethods extends Methods>(
  messenger: Messenger,
  channel: string | undefined,
  log: Log | undefined
) => {
  let isDestroyed = false
  const replyHandlers = new Map<string, ReplyHandler>()

  const handleMessage = (message: Message) => {
    if (!isReplyMessage(message)) {
      return
    }

    const { callId, value, isError, isSerializedErrorInstance } = message
    const replyHandler = replyHandlers.get(callId)

    if (!replyHandler) {
      return
    }

    replyHandlers.delete(callId)
    // Clear the per-call timeout once the reply lands; otherwise a successful
    // call leaves its timer pending until expiry (firing harmlessly against an
    // already-settled promise, but leaking a timer for up to `timeout` ms).
    clearTimeout(replyHandler.timeoutId)
    log?.(`Received ${replyHandler.methodPath.join('.')}() call`)

    if (isError) {
      replyHandler.reject(isSerializedErrorInstance ? deserializeError(value) : value)
    } else {
      replyHandler.resolve(value)
    }
  }

  messenger.addMessageHandler(handleMessage)

  const remoteProxy = createRemoteProxy((methodPath, args) => {
    if (isDestroyed) {
      throw getDestroyedConnectionMethodCallError(methodPath)
    }

    const callId = randomUUID()
    const lastArg = args[args.length - 1]
    const lastArgIsOptions = lastArg instanceof CallOptions
    const { timeout, transferables } = lastArgIsOptions ? lastArg : {}
    const argsWithoutOptions = lastArgIsOptions ? args.slice(0, -1) : args

    return new Promise((resolve, reject) => {
      // `globalThis.setTimeout`, NOT `window.setTimeout`: this proxy also runs
      // in React Native (the messenger only rewrites the wire format), where
      // `window` is an alias RN happens to provide but non-browser runtimes
      // (workers, some embedded JS engines) do not.
      const timeoutId =
        timeout !== undefined
          ? globalThis.setTimeout(() => {
              replyHandlers.delete(callId)
              reject(
                new PenpalError(
                  'METHOD_CALL_TIMEOUT',
                  `Method call ${methodPath.join('.')}() timed out after ${timeout}ms`
                )
              )
            }, timeout)
          : undefined

      replyHandlers.set(callId, {
        methodPath,
        resolve,
        reject,
        timeoutId,
      })

      try {
        const callMessage: CallMessage = {
          namespace,
          channel,
          type: 'CALL',
          id: callId,
          methodPath,
          args: argsWithoutOptions,
        }
        log?.(`Sending ${methodPath.join('.')}() call`)
        messenger.sendMessage(callMessage, transferables)
      } catch (error) {
        reject(new PenpalError('TRANSMISSION_FAILED', (error as Error).message))
      }
    })
  }) as RemoteProxy<TMethods>

  const destroy = () => {
    isDestroyed = true
    messenger.removeMessageHandler(handleMessage)

    for (const { methodPath, reject, timeoutId } of replyHandlers.values()) {
      clearTimeout(timeoutId)
      reject(getDestroyedConnectionMethodCallError(methodPath))
    }

    replyHandlers.clear()
  }

  return {
    remoteProxy,
    destroy,
  }
}

export default connectRemoteProxy
