import { Injectable } from "@nestjs/common"
import { InjectQueue } from "@nestjs/bullmq"
import type { Queue } from "bullmq"

@Injectable()
export class ReceiptMailer {
  constructor(@InjectQueue("receipts") private readonly receipts: Queue) {}

  async send(orderId: string, email: string) {
    await this.receipts.add("receipt", { orderId, email }, { attempts: 3 })
  }
}
