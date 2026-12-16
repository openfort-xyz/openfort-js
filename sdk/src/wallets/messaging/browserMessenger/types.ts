import type CallOptions from './CallOptions'
import type namespace from './namespace'

export type Methods = Record<string, (...args: never[]) => unknown>

export type RemoteProxy<TMethods extends Methods = Methods> = {
  [K in keyof TMethods]: (
    ...args: [...Parameters<TMethods[K]>, CallOptions?]
  ) => Promise<Awaited<ReturnType<TMethods[K]>>>
}

export type Connection<TMethods extends Methods = Methods> = {
  promise: Promise<RemoteProxy<TMethods>>
  // A native WebView must keep its listeners across local retries. Sending
  // DESTROY would make future handshakes fail until the WebView reloads.
  destroy: (notifyRemote?: boolean) => void
}

export type MethodPath = string[]

export type ErrorCode =
  | 'CONNECTION_DESTROYED'
  | 'CONNECTION_TIMEOUT'
  | 'INVALID_ARGUMENT'
  | 'METHOD_CALL_TIMEOUT'
  | 'METHOD_NOT_FOUND'
  | 'TRANSMISSION_FAILED'

export type SerializedError = {
  name: string
  message: string
  stack?: string
  penpalCode?: ErrorCode
}

type MessageBase = {
  namespace: typeof namespace
  // Purposely specifying undefined as a type rather than making this an
  // optional property so we don't forget to set it anywhere.
  channel: string | undefined
}

export type SynMessage = MessageBase & {
  type: 'SYN'
  participantId: string
}

export type Ack1Message = MessageBase & {
  type: 'ACK1'
  // Empty for the SDK, which does not expose methods to the iframe.
  methodPaths: MethodPath[]
}

export type Ack2Message = MessageBase & {
  type: 'ACK2'
}

export type CallMessage = MessageBase & {
  type: 'CALL'
  id: string
  methodPath: MethodPath
  args: unknown[]
}

export type ReplyMessage = MessageBase & {
  type: 'REPLY'
  callId: string
} & (
    | {
        value: unknown
        isError?: false
        isSerializedErrorInstance?: false
      }
    | {
        value: unknown
        isError: true
        isSerializedErrorInstance?: false
      }
    | {
        value: SerializedError
        isError: true
        isSerializedErrorInstance: true
      }
  )

export type DestroyMessage = MessageBase & {
  type: 'DESTROY'
}

export type Message = SynMessage | Ack1Message | Ack2Message | CallMessage | ReplyMessage | DestroyMessage

export type Log = (...args: unknown[]) => void
