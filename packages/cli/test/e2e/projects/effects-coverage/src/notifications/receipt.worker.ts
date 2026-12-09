import { Worker } from "bullmq"

export function startReceiptWorker(deliver: (email: string) => Promise<void>) {
  return new Worker("receipts", async (job) => deliver(job.data.email), { concurrency: 2 })
}
