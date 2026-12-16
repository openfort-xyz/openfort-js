import { randomUUID } from '../../../utils/crypto'
import connectRemoteProxy from './connectRemoteProxy'
import getPromiseWithResolvers from './getPromiseWithResolvers'
import { isAck1Message, isAck2Message, isSynMessage } from './guards'
import type Messenger from './messengers/Messenger'
import namespace from './namespace'
import PenpalError from './PenpalError'
import type { Ack1Message, Ack2Message, Log, Message, Methods, RemoteProxy, SynMessage } from './types'

type Options = {
  messenger: Messenger
  timeout: number | undefined
  channel: string | undefined
  log: Log | undefined
  /**
   * Called when the remote participant completes a NEW handshake after this
   * connection was already established — i.e. the remote page reloaded and
   * re-connected. The transport recovers transparently, but the remote's
   * in-memory state is gone and any in-flight calls were dropped, so
   * consumers usually want to log/report this and re-configure.
   */
  onRemoteReconnect: (() => void) | undefined
}

type HandshakeResult<TMethods extends Methods> = {
  remoteProxy: RemoteProxy<TMethods>
  destroy: () => void
}

// Both peers send SYN twice in case the first arrived before the listener.
// The larger participant ID sends ACK1, the other replies ACK2 with a port.
const shakeHands = <TMethods extends Methods>({
  messenger,
  timeout,
  channel,
  log,
  onRemoteReconnect,
}: Options): Promise<HandshakeResult<TMethods>> => {
  const participantId = randomUUID()
  let remoteParticipantId: string
  let completedRemoteParticipantId: string | undefined
  const destroyHandlers: (() => void)[] = []
  let isComplete = false

  const { promise, resolve, reject } = getPromiseWithResolvers<HandshakeResult<TMethods>, PenpalError>()

  const timeoutId =
    timeout !== undefined
      ? setTimeout(() => {
          reject(new PenpalError('CONNECTION_TIMEOUT', `Connection timed out after ${timeout}ms`))
        }, timeout)
      : undefined

  const destroy = () => {
    for (const destroyHandler of destroyHandlers) {
      destroyHandler()
    }
  }

  const completeHandshake = () => {
    if (isComplete) {
      // RN can yield duplicate ACKs. Only a new participant means a reload.
      if (remoteParticipantId !== completedRemoteParticipantId) {
        completedRemoteParticipantId = remoteParticipantId
        log?.('Remote participant re-connected after handshake completion')
        onRemoteReconnect?.()
      }
      return
    }

    const { remoteProxy, destroy: destroyMethodProxies } = connectRemoteProxy<TMethods>(messenger, channel, log)

    destroyHandlers.push(destroyMethodProxies)

    clearTimeout(timeoutId)
    isComplete = true
    completedRemoteParticipantId = remoteParticipantId

    resolve({
      remoteProxy,
      destroy,
    })
  }

  const sendSynMessage = () => {
    const synMessage: SynMessage = {
      namespace,
      type: 'SYN',
      channel,
      participantId,
    }
    log?.('Sending handshake SYN', synMessage)

    try {
      messenger.sendMessage(synMessage)
    } catch (error) {
      reject(new PenpalError('TRANSMISSION_FAILED', (error as Error).message))
    }
  }

  const handleSynMessage = (message: SynMessage) => {
    log?.('Received handshake SYN', message)

    if (message.participantId === remoteParticipantId) {
      return
    }

    remoteParticipantId = message.participantId

    // We send another SYN message in case the other participant was not ready
    // when we sent the first SYN message.
    sendSynMessage()

    if (participantId <= remoteParticipantId) {
      return
    }

    const ack1Message: Ack1Message = {
      namespace,
      channel,
      type: 'ACK1',
      methodPaths: [],
    }
    log?.('Sending handshake ACK1', ack1Message)

    try {
      messenger.sendMessage(ack1Message)
    } catch (error) {
      reject(new PenpalError('TRANSMISSION_FAILED', (error as Error).message))
    }
  }

  const handleAck1Message = (message: Ack1Message) => {
    log?.('Received handshake ACK1', message)
    const ack2Message: Ack2Message = {
      namespace,
      channel,
      type: 'ACK2',
    }
    log?.('Sending handshake ACK2', ack2Message)

    try {
      messenger.sendMessage(ack2Message)
    } catch (error) {
      reject(new PenpalError('TRANSMISSION_FAILED', (error as Error).message))
      return
    }

    completeHandshake()
  }

  const handleAck2Message = (message: Ack2Message) => {
    log?.('Received handshake ACK2', message)
    completeHandshake()
  }

  const handleMessage = (message: Message) => {
    if (isSynMessage(message)) {
      handleSynMessage(message)
    }

    if (isAck1Message(message)) {
      handleAck1Message(message)
    }

    if (isAck2Message(message)) {
      handleAck2Message(message)
    }
  }

  messenger.addMessageHandler(handleMessage)
  destroyHandlers.push(() => messenger.removeMessageHandler(handleMessage))

  sendSynMessage()

  return promise
}

export default shakeHands
