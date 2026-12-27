import { Pool } from "pg"

const pool = new Pool()

export async function post(orderId: string, amount: number): Promise<void> {
  const connection = await pool.connect()
  try {
    await connection.query("BEGIN")
    await connection.query("INSERT INTO ledger (order_id, amount) VALUES ($1, $2)", [orderId, amount])
    await connection.query("COMMIT")
  } finally {
    connection.release()
  }
}

export async function reverse(entryId: number): Promise<void> {
  await pool.query("DELETE FROM ledger WHERE entry_id = $1", [entryId])
}
