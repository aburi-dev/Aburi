export const FLASK_PREFIX = "framework:flask"

export type FlaskExtKind =
  | "framework:flask:app"
  | "framework:flask:blueprint"
  | "framework:flask:route"
  | "framework:flask:view"
  | "framework:flask:view-method"
  | "framework:flask:middleware"
  | "framework:flask:after-request"
  | "framework:flask:error-handler"
  | "framework:flask:registrar"
  | "framework:flask:factory"
