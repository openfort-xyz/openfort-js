export enum StorageKeys {
  AUTHENTICATION = 'openfort.authentication',
  ACCOUNT = 'openfort.account',
  TEST = 'openfort.test',
}

export interface IStorage {
  get(key: StorageKeys | string): Promise<string | null>
  save(key: StorageKeys | string, value: string): void
  remove(key: StorageKeys | string): void
  flush(): void
}
