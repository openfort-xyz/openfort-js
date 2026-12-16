import { type IStorage, StorageKeys } from '../../storage/istorage'

export class Authentication {
  /** `token` is '' for a cookie session: the session is an HttpOnly cookie, only type/userId are kept. */
  constructor(
    public readonly type: 'session' | 'third_party',
    public readonly token: string,
    public readonly userId: string,
    public readonly thirdPartyProvider?: string,
    public readonly thirdPartyTokenType?: string
  ) {}

  private static readonly thirdPartyTokens = new WeakMap<IStorage, string>()

  save(storage: IStorage): void {
    const isThirdParty = this.type === 'third_party'
    if (isThirdParty) {
      Authentication.thirdPartyTokens.set(storage, this.token)
    }

    storage.save(
      StorageKeys.AUTHENTICATION,
      JSON.stringify({
        type: this.type,
        token: isThirdParty || !this.token ? undefined : this.token,
        userId: this.userId,
        thirdPartyProvider: this.thirdPartyProvider,
        thirdPartyTokenType: this.thirdPartyTokenType,
      })
    )
  }

  static clear(storage: IStorage): void {
    Authentication.thirdPartyTokens.delete(storage)
    // Clear the storage
    storage.remove(StorageKeys.AUTHENTICATION)
  }

  static async fromStorage(storage: IStorage): Promise<Authentication | null> {
    const data = await storage.get(StorageKeys.AUTHENTICATION)
    if (!data) return null

    try {
      const parsed = JSON.parse(data)

      if (parsed.type === 'third_party') {
        parsed.token = Authentication.thirdPartyTokens.get(storage)
      }

      return new Authentication(
        parsed.type,
        parsed.token ?? '',
        parsed.userId || parsed.player,
        parsed.thirdPartyProvider,
        parsed.thirdPartyTokenType
      )
    } catch {
      return null
    }
  }
}

export function authHeaders(auth: Authentication | undefined, publishableKey: string) {
  if (auth?.thirdPartyProvider) {
    return {
      authorization: `Bearer ${publishableKey}`,
      'x-player-token': auth.token,
      'x-auth-provider': auth.thirdPartyProvider,
      'x-token-type': auth.thirdPartyTokenType,
    }
  }
  return {
    'x-project-key': publishableKey,
    ...(auth && { authorization: `Bearer ${auth.token}` }),
  }
}
