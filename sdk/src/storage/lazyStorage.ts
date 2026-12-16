import { ConfigurationError } from '../core/errors/openfortError'
import { type IStorage, StorageKeys } from './istorage'

/** Scope keys per project without touching browser storage during SSR. */
export class LazyStorage implements IStorage {
  private readonly prefix: string

  constructor(
    publishableKey: string,
    private readonly customStorage?: IStorage
  ) {
    this.prefix = `${publishableKey.slice(8, 16)}.`
  }

  private get browser(): Storage {
    if (typeof window === 'undefined' || typeof localStorage === 'undefined') {
      throw new ConfigurationError(
        'Storage not available. Please provide custom storage or use in browser environment.'
      )
    }
    return localStorage
  }

  async get(key: string): Promise<string | null> {
    const scoped = this.prefix + key
    return this.customStorage ? this.customStorage.get(scoped) : this.browser.getItem(scoped)
  }

  save(key: string, value: string): void {
    const scoped = this.prefix + key
    if (this.customStorage) this.customStorage.save(scoped, value)
    else this.browser.setItem(scoped, value)
  }

  remove(key: string): void {
    const scoped = this.prefix + key
    if (this.customStorage) this.customStorage.remove(scoped)
    else this.browser.removeItem(scoped)
  }

  flush(): void {
    for (const key of Object.values(StorageKeys)) this.remove(key)
  }
}
