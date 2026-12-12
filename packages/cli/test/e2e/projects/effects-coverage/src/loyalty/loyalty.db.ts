import { Kysely, PostgresDialect } from "kysely"
import { Pool } from "pg"

export interface LoyaltyTables {
  points: { order_id: string; amount: number; created_at: Date }
}

export const loyalty = new Kysely<LoyaltyTables>({
  dialect: new PostgresDialect({ pool: new Pool({ connectionString: process.env.LOYALTY_URL }) }),
})
