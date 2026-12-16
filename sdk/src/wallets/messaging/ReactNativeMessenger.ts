import { debugLog } from '../../utils/debug'
import type { MessagePoster } from '../types'
import { PenpalError } from './browserMessenger'
import { isMessage, isObject } from './browserMessenger/guards'
import type Messenger from './browserMessenger/messengers/Messenger'
import type { InitializeMessengerOptions, MessageHandler } from './browserMessenger/messengers/Messenger'
import namespace from './browserMessenger/namespace'
import type { Message } from './browserMessenger/types'

// Penpal's legacy WebView transport avoids MessagePorts. The iframe echoes
// call IDs unchanged, so concurrent calls can keep their original UUIDs.
function toWebView(message: Message) {
  switch (message.type) {
    case 'SYN':
      return { penpal: 'syn', participantId: message.participantId }
    case 'ACK1':
      return { penpal: 'synAck', methodNames: message.methodPaths }
    case 'ACK2':
      return { penpal: 'ack' }
    case 'CALL':
      return { penpal: 'call', id: message.id, methodName: message.methodPath.join('.'), args: message.args }
    default:
      return message
  }
}

function fromWebView(data: unknown): unknown {
  if (!isObject(data)) return data
  switch (data.penpal) {
    case 'syn':
      return { namespace, type: 'SYN', participantId: data.participantId }
    case 'synAck':
      return {
        namespace,
        type: 'ACK1',
        methodPaths: Array.isArray(data.methodNames) ? data.methodNames.map((name: string) => name.split('.')) : [],
      }
    case 'ack':
      return { namespace, type: 'ACK2' }
    case 'reply': {
      const reply = { namespace, type: 'REPLY', callId: String(data.id), value: data.returnValue }
      return data.resolution === 'fulfilled'
        ? reply
        : { ...reply, isError: true, isSerializedErrorInstance: data.returnValueIsError || false }
    }
    default:
      return data
  }
}

export class ReactNativeMessenger implements Messenger {
  private readonly handlers = new Set<MessageHandler>()
  private validateMessage?: InitializeMessengerOptions['validateReceivedMessage']
  private messageBuffer: unknown[] = []
  private flushScheduled = false

  constructor(private readonly messagePoster: MessagePoster) {
    if (!messagePoster || typeof messagePoster.postMessage !== 'function') {
      throw new PenpalError('CONNECTION_DESTROYED', 'Invalid message poster provided')
    }
  }

  initialize = (options?: InitializeMessengerOptions): void => {
    if (this.validateMessage) return
    this.validateMessage = options?.validateReceivedMessage ?? isMessage
    if (!this.messageBuffer.length) return

    // connect() attaches handlers after initialization. Queue later messages
    // behind the buffered SYN until those handlers can receive them all.
    this.flushScheduled = true
    queueMicrotask(() => {
      this.flushScheduled = false
      if (!this.validateMessage) return
      for (const message of this.messageBuffer.splice(0)) {
        try {
          this.processMessage(message)
        } catch (error) {
          debugLog('Failed to process buffered WebView message:', error)
        }
      }
    })
  }

  sendMessage = (message: Message): void => {
    if (!this.validateMessage) {
      throw new PenpalError('CONNECTION_DESTROYED', 'ReactNativeMessenger not initialized')
    }
    try {
      this.messagePoster.postMessage(JSON.stringify(toWebView(message)))
    } catch (error) {
      throw new PenpalError(
        'TRANSMISSION_FAILED',
        `Failed to send message through React Native WebView: ${error instanceof Error ? error.message : String(error)}`
      )
    }
  }

  addMessageHandler = (handler: MessageHandler): void => {
    this.handlers.add(handler)
  }

  removeMessageHandler = (handler: MessageHandler): void => {
    this.handlers.delete(handler)
  }

  handleMessage = (message: unknown): void => {
    if (!this.validateMessage || this.flushScheduled) {
      this.messageBuffer.push(message)
      return
    }
    this.processMessage(message)
  }

  private processMessage(message: unknown): void {
    const converted = fromWebView(message)
    if (!this.validateMessage?.(converted)) return
    for (const handler of this.handlers) {
      try {
        handler(converted)
      } catch (error) {
        debugLog('WebView message handler failed:', error)
      }
    }
  }

  // Penpal invokes destroy as a bare function.
  destroy = (): void => {
    if (!this.validateMessage) return
    this.handlers.clear()
    this.messageBuffer = []
    this.flushScheduled = false
    this.validateMessage = undefined
  }
}
