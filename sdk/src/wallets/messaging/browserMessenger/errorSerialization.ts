import PenpalError from './PenpalError'
import type { SerializedError } from './types'

/**
 * Converts a plain object into an error object.
 */
export const deserializeError = ({ name, message, stack, penpalCode }: SerializedError): Error => {
  const deserializedError = penpalCode ? new PenpalError(penpalCode, message) : new Error(message)

  deserializedError.name = name
  deserializedError.stack = stack

  return deserializedError
}
