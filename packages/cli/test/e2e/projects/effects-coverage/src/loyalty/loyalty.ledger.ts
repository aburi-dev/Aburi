import { sql } from "kysely"
import { loyalty } from "./loyalty.db"

export class LoyaltyLedger {
  async balance(orderId: string) {
    return await loyalty.selectFrom("points").select("amount").where("order_id", "=", orderId).executeTakeFirst()
  }

  async award(orderId: string, amount: number) {
    await loyalty.transaction().execute(async (trx) => {
      await trx.insertInto("points").values({ order_id: orderId, amount, created_at: new Date() }).execute()
    })
  }

  async expire(before: Date) {
    await sql`delete from points where created_at < ${before}`.execute(loyalty)
  }
}
