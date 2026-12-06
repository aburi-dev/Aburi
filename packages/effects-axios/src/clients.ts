import type { PackagePath } from "@aburi/plugin-registry/plugin-input"

export const AXIOS_MODULE = "axios"

export const NEST_AXIOS_MODULE = "@nestjs/axios"

/** The packages whose exports the plugin reads requests through. */
export const AXIOS_MODULES_LIST: readonly string[] = [AXIOS_MODULE, NEST_AXIOS_MODULE]

/**
 * What a name a package exports is to axios: `client`, the default instance, which is itself
 * callable; `factory`, the call that makes an instance; `instance`, a type an instance is declared
 * with, NestJS's `HttpService` among them.
 */
export type AxiosRole = "client" | "factory" | "instance"

const AXIOS_INSTANCE_TYPES: ReadonlySet<string> = new Set(["AxiosInstance", "AxiosStatic", "Axios"])

export function axiosRoleOf({ source, path }: PackagePath): AxiosRole | null {
  if (source === NEST_AXIOS_MODULE) return path.join(".") === "HttpService" ? "instance" : null
  if (source !== AXIOS_MODULE) return null
  // Under CommonJS the module is the default instance, so a namespace import reads it as its default.
  const [first, ...rest] = path[0] === "default" ? path.slice(1) : path
  if (first === undefined) return "client"
  if (rest.length > 0) return null
  if (first === "create") return "factory"
  return AXIOS_INSTANCE_TYPES.has(first) ? "instance" : null
}
