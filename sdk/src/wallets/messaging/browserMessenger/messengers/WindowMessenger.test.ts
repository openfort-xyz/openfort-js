import { expect, it, vi } from 'vitest'
import { isMessage } from '../guards'
import WindowMessenger from './WindowMessenger'

it('accepts a handshake only from the configured window and origin, then pins the reply to that origin', () => {
  vi.stubGlobal('window', new EventTarget())
  const postMessage = vi.fn()
  const remoteWindow = { postMessage } as unknown as Window
  const origin = 'https://embed.test'
  const messenger = new WindowMessenger({ remoteWindow, allowedOrigins: [origin] })
  messenger.initialize({ validateReceivedMessage: isMessage })
  try {
    const receive = vi.fn()
    messenger.addMessageHandler(receive)
    const data = { namespace: 'penpal', type: 'SYN', participantId: 'child' }
    window.dispatchEvent(new MessageEvent('message', { source: remoteWindow, origin: 'https://other.test', data }))
    window.dispatchEvent(new MessageEvent('message', { source: window, origin, data }))
    expect(receive).not.toHaveBeenCalled()
    window.dispatchEvent(new MessageEvent('message', { source: remoteWindow, origin, data }))
    expect(receive).toHaveBeenCalledOnce()
    messenger.sendMessage({ namespace: 'penpal', channel: undefined, type: 'ACK1', methodPaths: [] })
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'ACK1' }),
      expect.objectContaining({ targetOrigin: origin })
    )
  } finally {
    messenger.destroy()
    vi.unstubAllGlobals()
  }
})
