import { humanId } from '../../utils/humanId'
import {
  PasskeyAssertionFailedError,
  PasskeyCreationFailedError,
  PasskeyPRFNotSupportedError,
  PasskeySeedInvalidError,
  PasskeyUserCancelledError,
} from './errors'
import {
  DEFAULT_PASSKEY_DISPLAY_NAME,
  type IPasskeyHandler,
  type PasskeyCreateConfig,
  type PasskeyDeriveConfig,
  type PasskeyDetails,
} from './types'
import { arrayBufferToBase64URL, base64ToArrayBuffer } from './utils'

const AES_KEY_LENGTHS = [16, 24, 32]

/**
 * PasskeyHandler handles operations related to passkeys.
 * This class is ONLY suitable for key-derivation related use cases.
 * That is, it's not designed (and must NOT be used) for authentication.
 */
export class PasskeyHandler implements IPasskeyHandler {
  private readonly rpId?: string
  private readonly rpName?: string
  private readonly displayName: string
  private readonly timeoutMs: number

  /**
   * Creates a new passkey handler
   * @param rpId The issuer's domain name
   * @param rpName The issuer's display name
   * @param displayName Credential display name shown in passkey dialogs
   * @param timeoutMs Timeout (in milliseconds) before a passkey dialog expires
   * @param derivedKeyLengthBytes Byte length for target keys (16, 24, or 32)
   */
  constructor({ rpId, rpName, displayName, timeoutMs, derivedKeyLengthBytes }: PasskeyHandlerConfig = {}) {
    this.rpId = rpId
    this.rpName = rpName
    this.displayName = displayName ?? DEFAULT_PASSKEY_DISPLAY_NAME
    this.timeoutMs = timeoutMs ?? 60_000
    if (!AES_KEY_LENGTHS.includes(derivedKeyLengthBytes ?? 32)) {
      throw new Error(`Invalid key byte length ${derivedKeyLengthBytes}`)
    }
  }

  static randomPasskeyName(): string {
    return humanId()
  }

  // Local challenges are for key derivation only. Authentication would
  // require a server-issued challenge to prevent replay.
  private prfOptions(seed: string) {
    if (!seed?.trim()) throw new PasskeySeedInvalidError()
    return {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      extensions: { prf: { eval: { first: new TextEncoder().encode(seed) } } },
    }
  }

  private keyFromAssertion(assertion: PublicKeyCredential): string {
    const clientExtResults = assertion.getClientExtensionResults()

    if (!clientExtResults) {
      throw new PasskeyPRFNotSupportedError('Passkey fetch failed: no client extension results')
    }

    const prfResults = clientExtResults.prf

    if (!prfResults?.results) {
      throw new PasskeyPRFNotSupportedError('PRF extension not supported or missing results')
    }
    const { first } = prfResults.results
    // Preserve AES key validation while using the original PRF bytes.
    if (!AES_KEY_LENGTHS.includes(first.byteLength)) throw new DOMException('Invalid key length', 'DataError')
    const bytes = ArrayBuffer.isView(first) ? new Uint8Array(first.buffer, first.byteOffset, first.byteLength) : first
    return arrayBufferToBase64URL(bytes)
  }

  /**
   * Prompts the user to create a passkey.
   * @param id User identifier
   * @param seed Seed phrase for PRF key derivation
   * @returns PasskeyDetails with passkey details if passkey creation was successful
   * @throws PasskeySeedInvalidError if seed is empty
   * @throws PasskeyUserCancelledError if user cancels the operation
   * @throws PasskeyPRFNotSupportedError if PRF extension fails
   * @throws PasskeyCreationFailedError for other failures
   */
  async createPasskey({ id, seed }: PasskeyCreateConfig): Promise<PasskeyDetails> {
    const publicKey: PublicKeyCredentialCreationOptions = {
      ...this.prfOptions(seed),
      timeout: this.timeoutMs,
      rp: {
        id: this.rpId,
        name: this.rpName!,
      },
      user: {
        id: new TextEncoder().encode(id),
        name: id,
        displayName: this.displayName,
      },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 }, // ES256
        // Mostly here for compatibility (fallback in case ES256 is not available)
        { type: 'public-key', alg: -257 }, // RS256
      ],
      authenticatorSelection: {
        // Makes things easier: the SDK doesn't need to fetch/remember any kind of credential ID
        // (that is, rpId + authenticator logic on user's side should be enough for multi-device creds)
        residentKey: 'required',
        userVerification: 'required',
      },
      attestation: 'direct',
    }

    let credential: PublicKeyCredential | null
    try {
      credential = (await navigator.credentials.create({ publicKey })) as PublicKeyCredential | null
    } catch (e) {
      // Check for user cancellation (NotAllowedError is thrown when user cancels)
      if (e instanceof Error && e.name === 'NotAllowedError') {
        throw new PasskeyUserCancelledError()
      }
      throw new PasskeyCreationFailedError(
        e instanceof Error ? e.message : 'Unknown error',
        e instanceof Error ? e : undefined
      )
    }

    if (!credential) {
      // Null result typically indicates user cancellation
      throw new PasskeyUserCancelledError()
    }

    let key: string
    try {
      key = this.keyFromAssertion(credential)
    } catch (e) {
      // If PRF fails after credential creation, log warning about orphaned passkey
      if (e instanceof PasskeyPRFNotSupportedError) {
        console.warn(
          `[Openfort] Passkey created but PRF extension failed. A passkey credential may exist on the device that cannot be used for wallet recovery. Credential ID: ${arrayBufferToBase64URL(credential.rawId)}`
        )
      }
      throw e
    }

    return {
      id: arrayBufferToBase64URL(credential.rawId),
      displayName: this.displayName,
      key,
    }
  }

  /**
   * Derive and export a key using local passkey
   * @param id Internal ID of the passkey
   * @param seed Seed phrase to derive passkey ID
   * @returns base64url encoded derived key
   * @throws PasskeySeedInvalidError if seed is empty
   * @throws PasskeyUserCancelledError if user cancels the operation
   * @throws PasskeyPRFNotSupportedError if PRF extension fails
   * @throws PasskeyAssertionFailedError for other failures
   */
  async deriveAndExportKey({ id, seed }: PasskeyDeriveConfig): Promise<string> {
    const options = this.prfOptions(seed)
    let assertion: PublicKeyCredential | null
    try {
      assertion = (await navigator.credentials.get({
        publicKey: {
          ...options,
          rpId: this.rpId,
          allowCredentials: [
            {
              id: base64ToArrayBuffer(id),
              type: 'public-key',
            },
          ],
          userVerification: 'required',
        },
      })) as PublicKeyCredential | null
    } catch (e) {
      // Check for user cancellation (NotAllowedError is thrown when user cancels)
      if (e instanceof Error && e.name === 'NotAllowedError') {
        throw new PasskeyUserCancelledError()
      }
      throw new PasskeyAssertionFailedError(
        e instanceof Error ? e.message : 'Unknown error',
        e instanceof Error ? e : undefined
      )
    }

    if (!assertion) {
      // Null result typically indicates user cancellation
      throw new PasskeyUserCancelledError()
    }

    return this.keyFromAssertion(assertion)
  }
}

interface PasskeyHandlerConfig {
  rpId?: string
  rpName?: string
  /** Credential display name shown in passkey dialogs */
  displayName?: string
  /** Timeout in milliseconds before passkey dialog expires (default: 60000) */
  timeoutMs?: number
  /** Derived key length in bytes: 16, 24, or 32 (default: 32) */
  derivedKeyLengthBytes?: number
}
