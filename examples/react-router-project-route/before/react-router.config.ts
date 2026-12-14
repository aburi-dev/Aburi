import type { Config } from "@react-router/dev/config"

// Server middleware runs only with this flag before React Router 8.
export default {
  future: { v8_middleware: true },
} satisfies Config
