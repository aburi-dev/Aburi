export const DJANGO_PREFIX = "framework:django"

export type DjangoExtKind =
  | "framework:django:urlconf"
  | "framework:django:root-urlconf"
  | "framework:django:view"
  | "framework:django:view-method"
  | "framework:django:viewset"
  | "framework:django:viewset-method"
  | "framework:django:router"
  | "framework:django:registrar"
  | "framework:django:middleware"
