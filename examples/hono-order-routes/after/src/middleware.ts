import { createMiddleware } from "hono/factory"

export const requireUser = createMiddleware(async (c, next) => {
  if (!c.req.header("authorization")) return c.text("Unauthorized", 401)
  await next()
})

export const requireAdmin = createMiddleware(async (c, next) => {
  if (c.req.header("x-role") !== "admin") return c.text("Forbidden", 403)
  await next()
})
