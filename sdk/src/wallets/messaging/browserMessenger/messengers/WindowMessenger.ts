import { isAck1Message, isAck2Message, isSynMessage } from '../guards'
import PenpalBugError from '../PenpalBugError'
import PenpalError from '../PenpalError'
import type { Log, Message } from '../types'
import type Messenger from './Messenger'
import type { InitializeMessengerOptions, MessageHandler } from './Messenger'

type Options = {
  /**
   * The window with which the current window will communicate.
   */
  remoteWindow: Window
  /**
   * An array of strings or regular expressions defining to which origins
   * communication will be allowed. If not provided, communication will be
   * restricted to the origin of the current page. You may specify an allowed
   * origin of `*` to not restrict communication, but beware the risks of
   * doing so.
   */
  allowedOrigins?: (string | RegExp)[]
}

/**
 * Handles the details of communicating with a child window.
 */
class WindowMessenger implements Messenger {
  readonly #remoteWindow: Window

  readonly #allowedOrigins: [string | RegExp, ...(string | RegExp)[]]

  #log?: Log

  #validateReceivedMessage?: (data: unknown) => data is Message

  #concreteRemoteOrigin?: string

  #messageCallbacks = new Set<(message: Message) => void>()

  #port?: MessagePort

  constructor({ remoteWindow, allowedOrigins }: Options) {
    if (!remoteWindow) {
      throw new PenpalError('INVALID_ARGUMENT', 'remoteWindow must be defined')
    }

    this.#remoteWindow = remoteWindow
    this.#allowedOrigins = allowedOrigins?.length
      ? (allowedOrigins as [string | RegExp, ...(string | RegExp)[]])
      : [window.origin]
  }

  initialize = ({ log, validateReceivedMessage }: InitializeMessengerOptions) => {
    this.#log = log
    this.#validateReceivedMessage = validateReceivedMessage
    window.addEventListener('message', this.#handleMessageFromRemoteWindow)
  }

  sendMessage = (message: Message, transferables?: Transferable[]): void => {
    if (isSynMessage(message) || isAck1Message(message)) {
      const originForSending = this.#getOriginForSendingMessage(message)
      this.#remoteWindow.postMessage(message, {
        targetOrigin: originForSending,
        transfer: transferables,
      })
      return
    }

    if (isAck2Message(message)) {
      const { port1, port2 } = new MessageChannel()
      this.#port = port1
      port1.addEventListener('message', this.#handleMessageFromPort)
      port1.start()
      const transferablesToSend = [port2, ...(transferables || [])]
      const originForSending = this.#getOriginForSendingMessage(message)
      this.#remoteWindow.postMessage(message, {
        targetOrigin: originForSending,
        transfer: transferablesToSend,
      })
      return
    }

    if (this.#port) {
      this.#port.postMessage(message, {
        transfer: transferables,
      })
      return
    }

    throw new PenpalBugError('Port is undefined')
  }

  addMessageHandler = (callback: MessageHandler): void => {
    this.#messageCallbacks.add(callback)
  }

  removeMessageHandler = (callback: MessageHandler): void => {
    this.#messageCallbacks.delete(callback)
  }

  destroy = () => {
    window.removeEventListener('message', this.#handleMessageFromRemoteWindow)
    this.#destroyPort()
    this.#messageCallbacks.clear()
  }

  #isAllowedOrigin = (origin: string) =>
    this.#allowedOrigins.some((allowedOrigin) =>
      allowedOrigin instanceof RegExp ? allowedOrigin.test(origin) : allowedOrigin === origin || allowedOrigin === '*'
    )

  #getOriginForSendingMessage = (message: Message) => {
    // It's safe to send the SYN message to any origin because it doesn't contain
    // anything sensitive. When Penpal receives a SYN message, the origin on
    // the message (which we call the concrete origin) is validated against the
    // configured allowed origins. All subsequent messages will be sent to the
    // concrete origin.
    // If you decide to change this, consider https://github.com/Aaronius/penpal/issues/103
    if (isSynMessage(message)) {
      return '*'
    }

    if (!this.#concreteRemoteOrigin) {
      throw new PenpalBugError('Concrete remote origin not set')
    }

    // If the concrete remote origin (the origin we received from the remote
    // on a prior message) is 'null', it means the remote is within
    // an "opaque origin". The only way to post a message to an
    // opaque origin is by using '*'. This does carry some security risk,
    // so we only do this if the consumer has specifically defined '*' as
    // an allowed origin. Opaque origins occur, for example, when
    // loading an HTML document directly from the filesystem (not a
    // web server) or through a data URI.
    return this.#concreteRemoteOrigin === 'null' && this.#allowedOrigins.includes('*')
      ? '*'
      : this.#concreteRemoteOrigin
  }

  #destroyPort = () => {
    this.#port?.removeEventListener('message', this.#handleMessageFromPort)
    this.#port?.close()
    this.#port = undefined
  }

  #handleMessageFromRemoteWindow = ({ source, origin, ports, data }: MessageEvent): void => {
    if (source !== this.#remoteWindow) {
      return
    }

    // Origin is checked before `data` is read, so a disallowed origin cannot
    // affect messenger state.
    if (!this.#isAllowedOrigin(origin)) {
      this.#log?.(
        `Received a message from origin \`${origin}\` which did not match ` +
          `allowed origins \`[${this.#allowedOrigins.join(', ')}]\``
      )
      return
    }

    if (!this.#validateReceivedMessage?.(data)) {
      return
    }

    if (isSynMessage(data)) {
      // If we receive a SYN message and already have a port, it means
      // the child is re-connecting, in which case we'll receive a new port.
      // For this reason, we always make sure we destroy the existing port.
      this.#destroyPort()
      this.#concreteRemoteOrigin = origin
    }

    if (isAck2Message(data)) {
      ;[this.#port] = ports

      if (!this.#port) {
        throw new PenpalBugError('No port received on ACK2')
      }

      this.#port.addEventListener('message', this.#handleMessageFromPort)
      this.#port.start()
    }

    for (const callback of this.#messageCallbacks) {
      callback(data)
    }
  }

  #handleMessageFromPort = ({ data }: MessageEvent): void => {
    if (!this.#validateReceivedMessage?.(data)) {
      return
    }

    for (const callback of this.#messageCallbacks) {
      callback(data)
    }
  }
}

export default WindowMessenger
