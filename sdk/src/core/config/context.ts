import { BackendApiClients } from '@openfort/openapi-clients'
import type { IStorage } from '../../storage/istorage'
import type { OpenfortEventMap } from '../../types/types'
import type TypedEventEmitter from '../../utils/typedEventEmitter'
import type { SDKConfiguration } from './config'

export class SDKContext {
  readonly clients: BackendApiClients
  initialized = false

  constructor(
    readonly configuration: SDKConfiguration,
    readonly storage: IStorage,
    readonly eventEmitter: TypedEventEmitter<OpenfortEventMap>
  ) {
    this.clients = new BackendApiClients({
      basePath: configuration.backendUrl,
      accessToken: configuration.baseConfiguration.publishableKey,
      nativeAppIdentifier: configuration.nativeAppIdentifier,
      storage,
      withCredentials: configuration.cookieSession,
      onLogout: () => eventEmitter.emit('onLogout'),
      onRequest: configuration.onRequest,
    })
  }
}
