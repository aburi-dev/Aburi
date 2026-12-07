import { Injectable } from "@nestjs/common"
import { request } from "undici"

@Injectable()
export class OrderWebhook {
  async notify(orderId: string, status: string) {
    await fetch(`https://hooks.example.com/orders/${orderId}`, {
      method: "POST",
      body: JSON.stringify({ status }),
    })
  }

  async reachable() {
    const { statusCode } = await request("https://hooks.example.com/health", { method: "HEAD" })
    return statusCode === 200
  }
}
