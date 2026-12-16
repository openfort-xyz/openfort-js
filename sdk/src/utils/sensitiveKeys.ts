/**
 * Fragments of property names treated as sensitive wherever the SDK
 * serialises data it does not control. Debug logging and telemetry share
 * this list so the two policies cannot drift apart.
 *
 * Matched as substrings of the key with case and `-`/`_` separators
 * normalised away: payload fields are compound names (`accessToken`,
 * `deviceShare`, `x-player-token`, `encryption_session`), and a new field
 * built from one of these fragments should be redacted without anyone
 * remembering to extend this list.
 */
const SENSITIVE_KEY_FRAGMENTS = [
  'authorization',
  'cookie',
  'credential',
  'encryptionsession',
  'jwt',
  'key',
  'password',
  'secret',
  'seed',
  'share',
  'signature',
  'token',
]

const REDACTED = '[redacted]'

function isSensitiveKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[-_]/g, '')
  return SENSITIVE_KEY_FRAGMENTS.some((fragment) => normalized.includes(fragment))
}

// Always copy. Nested values may be frozen objects owned by the application.
export function redact(
  value: unknown,
  target: 'debug' | 'sentry',
  depth = 0,
  ancestors = new WeakSet<object>()
): unknown {
  if (value === null || typeof value !== 'object') return value
  if (target === 'debug' && depth >= 6) return '[depth limit]'
  if (target === 'sentry' && depth > 8) return value
  if (ancestors.has(value)) return '[circular]'
  // Track only the current path — entries are removed on the way back up —
  // so an object referenced from two sibling positions is rendered in both,
  // and only a genuine cycle is cut off.
  ancestors.add(value)

  let output: unknown
  if (Array.isArray(value)) {
    output = value.map((entry) => redact(entry, target, depth + 1, ancestors))
  } else {
    const copy: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value)) {
      copy[key] = isSensitiveKey(key) ? REDACTED : redact(entry, target, depth + 1, ancestors)
    }
    output = copy
  }
  ancestors.delete(value)
  return output
}
