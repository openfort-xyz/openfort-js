import { isAxiosError } from 'axios'
import { extractApiError } from './internal/extractApiError'
import { OpenfortError, RequestError } from './openfortError'
import { sentry } from './sentry'

export async function withApiError<T>(fn: () => Promise<T>, { context }: { context?: string } = {}): Promise<T> {
  try {
    return await fn()
  } catch (error) {
    // Transform error to OpenfortError
    let openfortError: OpenfortError

    if (isAxiosError(error)) {
      openfortError = extractApiError(error)
    } else if (error instanceof OpenfortError) {
      openfortError = error
    } else {
      openfortError = new RequestError((error as Error)?.message || 'An unexpected error occurred')
    }

    if (context) sentry.captureError(context, openfortError)
    throw openfortError
  }
}

export function call<T>(context: string, request: () => Promise<{ data: T }>): Promise<T> {
  return withApiError(async () => (await request()).data, { context })
}
