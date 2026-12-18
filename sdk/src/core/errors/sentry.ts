import type { Client, EventHint, Scope } from '@sentry/core'
import type { OpenfortSDKConfiguration } from '../../types'
import { redact } from '../../utils/sensitiveKeys'
import { PACKAGE, VERSION } from '../../version'

const SENTRY_DSN = 'https://64a03e4967fb4dad3ecb914918c777b6@o4504593015242752.ingest.us.sentry.io/4509292415287296' // Prod

/**
 * The DSN this SDK reports to, parsed once. Incoming clients are checked
 * against it so telemetry cannot be redirected to another destination.
 *
 * Parsed with string operations rather than the `URL` constructor: this
 * module is evaluated when the SDK is imported, and React Native's built-in
 * `URL` implements only part of the spec — accessors such as `username`,
 * `host` and `pathname` throw or return `undefined` unless the host app
 * installs a polyfill.
 */
const EXPECTED_DSN = (() => {
  const [, publicKey = '', host = '', projectId = ''] = /^https:\/\/([^@]+)@([^/]+)\/(.+)$/.exec(SENTRY_DSN) ?? []
  return { publicKey, host, projectId }
})()

function scrubEvent<T extends object>(event: T): T {
  // `sdkProcessingMetadata` is Sentry-internal bookkeeping that can hold live
  // Scope and Client instances; it is stripped before transport and must keep
  // its identity, so it bypasses the scrub.
  const { sdkProcessingMetadata, ...rest } = event as T & { sdkProcessingMetadata?: unknown }
  const scrubbed = redact(rest, 'sentry') as T & { sdkProcessingMetadata?: unknown }
  if (sdkProcessingMetadata !== undefined) scrubbed.sdkProcessingMetadata = sdkProcessingMetadata
  return scrubbed
}

declare module '@sentry/core' {
  interface Client {
    captureError: (context: string, error: Error, hint?: EventHint, scope?: Scope) => void
  }
}

// biome-ignore lint/complexity/noStaticOnlyClass: Sentry wrapper uses static-only pattern for singleton-like behavior
export class InternalSentry {
  private static sentryInstance: Client | undefined

  private static disabled = false

  private static initGeneration = 0

  private static queuedCalls: Array<{ fn: string; args: any[] }> = []

  private static baseTags: {
    projectId: string
    sdk: string
    sdkVersion: string
  }

  private static set sentry(sentry: Client) {
    const dsn = sentry.getDsn()
    if (!dsn) {
      throw new Error('Sentry DSN is not set')
    }

    if (
      dsn.projectId !== EXPECTED_DSN.projectId ||
      dsn.host !== EXPECTED_DSN.host ||
      dsn.publicKey !== EXPECTED_DSN.publicKey
    ) {
      throw new Error('Sentry DSN is not valid')
    }

    sentry.captureError = (context: string, error: Error, hint?: EventHint, _scope?: Scope) => {
      // Skip Sentry notification for 400 and 401 errors
      // Check both AuthenticationError.statusCode and RequestError.statusCode
      const statusCode = (error as any).statusCode
      if (statusCode === 400 || statusCode === 401) {
        return
      }

      // Extract error properties for OpenfortError instances
      const openfortError = error as any
      const extra: Record<string, unknown> = {}
      for (const field of [
        'statusCode',
        'requestId',
        'audience',
        'scope',
        'accountId',
        'userId',
        'provider',
        'recoveryMethod',
      ]) {
        if (openfortError[field]) extra[field] = openfortError[field]
      }

      const captureContext = hint?.captureContext as any
      sentry.captureException(error, {
        ...hint,
        captureContext: {
          ...captureContext,
          extra: {
            ...captureContext?.extra,
            errorCode: openfortError.error,
            errorDescription: openfortError.error_description,
            errorClass: error.constructor.name,
            ...extra,
          },
          tags: {
            ...InternalSentry.baseTags,
            context,
            errorClass: error.constructor.name,
          },
        },
      })
    }

    InternalSentry.sentryInstance = sentry
  }

  public static get sentry(): Client {
    return InternalSentry.proxy
  }

  public static async init({
    sentry,
    configuration,
  }: {
    sentry?: Client
    configuration?: OpenfortSDKConfiguration
  }): Promise<void> {
    const generation = ++InternalSentry.initGeneration
    InternalSentry.disabled = configuration?.disableTelemetry === true

    // The reporter is shared: opting out also discards earlier buffered events.
    if (InternalSentry.disabled) {
      InternalSentry.sentryInstance = undefined
      InternalSentry.queuedCalls = []
      return
    }

    if (sentry) {
      InternalSentry.sentry = sentry
      return
    }

    // Never let telemetry break the host app. The dynamic import can fail to
    // resolve in some bundlers (notably Metro / React Native), so swallow any
    // error — queued capture calls simply stay unsent. It goes through our own
    // module (not `import('@sentry/browser')` directly): a namespace import of
    // Sentry defeats tree-shaking and ships Replay/Feedback, ~90 kB brotli.
    try {
      const { createSentryClient } = await import('./sentryClient')
      // A later init (including opt-out) supersedes this in-flight import.
      if (generation !== InternalSentry.initGeneration) return

      InternalSentry.sentry = createSentryClient({
        dsn: SENTRY_DSN,
        release: `${PACKAGE}@${VERSION}`,
        // Applies to every event the client prepares, including bare
        // captureException calls that skip the wrappers above.
        beforeSend: (event) =>
          InternalSentry.disabled || generation !== InternalSentry.initGeneration ? null : scrubEvent(event),
      })

      InternalSentry.baseTags = {
        projectId: configuration?.baseConfiguration.publishableKey ?? '',
        sdk: PACKAGE,
        sdkVersion: VERSION,
      }

      InternalSentry.processQueuedCalls()
    } catch {
      // Telemetry unavailable — continue without it.
    }
  }

  private static proxy = new Proxy({} as Client, {
    get(_, prop: string) {
      // Check on invocation too: callers may keep a delegate across init calls.
      return (...args: any[]) => {
        if (InternalSentry.disabled) return
        const client = InternalSentry.sentryInstance as Record<string, any> | undefined
        if (typeof client?.[prop] === 'function') return client[prop](...args)
        InternalSentry.queuedCalls.push({ fn: prop, args })
      }
    },
  })

  private static processQueuedCalls(): void {
    if (InternalSentry.sentryInstance) {
      // Process all queued calls
      InternalSentry.queuedCalls.forEach(({ fn, args }) => {
        const client = InternalSentry.sentryInstance as Record<string, any> | undefined
        if (!InternalSentry.disabled && typeof client?.[fn] === 'function') {
          client[fn](...args)
        }
      })
      InternalSentry.queuedCalls = []
    }
  }
}

export const { sentry } = InternalSentry
