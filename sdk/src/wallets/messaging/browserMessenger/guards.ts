import namespace from './namespace'
import type { Ack1Message, Ack2Message, DestroyMessage, Message, ReplyMessage, SynMessage } from './types'

export const isObject = (value: unknown): value is Record<string | number | symbol, unknown> =>
  typeof value === 'object' && value !== null

export const isMessage = (data: unknown): data is Message => isObject(data) && data.namespace === namespace

export const isSynMessage = (message: Message): message is SynMessage => message.type === 'SYN'

export const isAck1Message = (message: Message): message is Ack1Message => message.type === 'ACK1'

export const isAck2Message = (message: Message): message is Ack2Message => message.type === 'ACK2'

export const isReplyMessage = (message: Message): message is ReplyMessage => message.type === 'REPLY'

export const isDestroyMessage = (message: Message): message is DestroyMessage => message.type === 'DESTROY'
