export const AXUM_PREFIX = "framework:axum"

export type AxumExtKind =
  | "framework:axum:handler"
  | "framework:axum:middleware"
  | "framework:axum:extractor"
  | "framework:axum:registrar"
