import type { TasksClient } from '../clients/tasks-client.js'
import type { ContractValidator } from '../contract/validator.js'
import type { Logger } from '../logger.js'
import type { AuthService } from '../modules/auth/service.js'
import type { KeyStore } from '../modules/auth/keys.js'
import type { TokenService } from '../modules/auth/tokens.js'

/** Dependencias compartidas por las rutas; las construye `createApp`. */
export interface RouteContext {
  validator: ContractValidator
  logger: Logger
  auth: AuthService
  keys: KeyStore
  tokens: TokenService
  tasks: TasksClient
}
