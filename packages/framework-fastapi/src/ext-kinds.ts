export const FASTAPI_PREFIX = "framework:fastapi"

export type FastapiExtKind =
  | "framework:fastapi:app"
  | "framework:fastapi:router"
  | "framework:fastapi:route"
  | "framework:fastapi:websocket"
  | "framework:fastapi:middleware"
  | "framework:fastapi:exception-handler"
  | "framework:fastapi:event-handler"
  | "framework:fastapi:registrar"
  | "framework:fastapi:factory"
