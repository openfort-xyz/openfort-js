import { redact } from './sensitiveKeys'

function sanitize(value: unknown): string {
  const redacted = redact(value, 'debug')
  let str: string
  if (typeof redacted === 'object' && redacted !== null) {
    try {
      str = JSON.stringify(redacted)
    } catch {
      str = '[unserializable]'
    }
  } else {
    str = String(redacted)
  }
  // Escape newlines so a crafted value cannot forge additional log lines.
  return str.replace(/[\r\n]/g, '\\n')
}

let enabled = false

export function setDebug(enabledForSDK: boolean) {
  enabled = enabledForSDK
}

export function debugLog(...args: unknown[]): void {
  if (enabled) {
    console.log(`${new Date().toISOString()} [SDK]`, ...args.map(sanitize))
  }
}
