import { eq } from "drizzle-orm"
import { Hono } from "hono"
import { db, orders } from "./db"
import { requireAdmin, requireUser } from "./middleware"

export const ordersApp = new Hono()

ordersApp.get("/:id", requireUser, async (c) => {
  const [order] = await db.select().from(orders).where(eq(orders.id, c.req.param("id")))
  return order ? c.json(order) : c.notFound()
})

ordersApp.delete("/:id", requireUser, requireAdmin, async (c) => {
  await db.delete(orders).where(eq(orders.id, c.req.param("id")))
  return c.body(null, 204)
})
