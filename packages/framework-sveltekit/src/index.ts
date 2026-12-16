export { classifySvelteKitSymbol } from "./classify"
export {
  type HooksModule,
  MODULE_EXTENSIONS,
  type RouteModule,
  recognizeSvelteKitFile,
  routePath,
  type SvelteKitFile,
} from "./files"
export {
  frameworkSvelteKitManifest,
  SVELTEKIT_DERIVED_BY_PREFIX,
  type SvelteKitExtKind,
} from "./manifest"
export { SvelteKitFrameworkPlugin, svelteKitFrameworkPlugin } from "./plugin"
export type { SvelteKitRole } from "./roles"
