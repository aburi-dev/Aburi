import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/node-postgres"
import { integer, pgTable, text, timestamp } from "drizzle-orm/pg-core"

export const orders = pgTable("orders", {
  id: text("id").primaryKey(),
  customerId: text("customer_id").notNull(),
  totalCents: integer("total_cents").notNull(),
  cancelledAt: timestamp("cancelled_at"),
})

export const db = drizzle(process.env.DATABASE_URL ?? "")

export async function cancelOrder(id: string) {
  await db.update(orders).set({ cancelledAt: new Date() }).where(eq(orders.id, id))
}
