import { exec } from "node:child_process"
import { randomUUID } from "node:crypto"
import { readFile, writeFile } from "node:fs/promises"
import { promisify } from "node:util"

const run = promisify(exec)

const bucket = process.env.EXPORT_BUCKET ?? "exports"

export async function exportSales(day: string): Promise<string> {
  const template = await readFile("templates/sales.csv", "utf8")
  const file = `/tmp/sales-${randomUUID()}.csv`
  await writeFile(file, template.replaceAll("{day}", day))
  await run(`aws s3 cp ${file} s3://${bucket}/`)
  return file
}

export function runNightly(): void {
  setInterval(() => exportSales(new Date().toISOString()), 86_400_000)
  process.on("SIGTERM", () => process.exit(0))
}
