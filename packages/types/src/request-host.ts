/** The names a machine goes by to itself. */
const LOCAL_HOSTS: ReadonlySet<string> = new Set([
  "localhost",
  "127.0.0.1",
  "0.0.0.0",
  "[::1]",
  "[::]",
])

/**
 * Whether a URL's authority may be a service of the workspace: this machine, or a host the source
 * leaves wholly to a substitution, spelled `*`. Any other is outside it, one that names its domain
 * around a substitution included.
 */
export function mayServeWorkspace(authority: string): boolean {
  const host = authority.slice(authority.lastIndexOf("@") + 1)
  const port = host.startsWith("[") ? host.indexOf("]:") + 1 : host.lastIndexOf(":")
  const name = port > 0 ? host.slice(0, port) : host
  return name === "*" || LOCAL_HOSTS.has(name.toLowerCase())
}
