import { Injectable } from "@nestjs/common"
import { redis } from "./redis"

@Injectable()
export class CartCache {
  async lines(cartId: string) {
    return await redis.hgetall(`cart:${cartId}`)
  }

  async add(cartId: string, sku: string, quantity: number) {
    await redis.hincrby(`cart:${cartId}`, sku, quantity)
    await redis.publish("cart.updated", cartId)
  }
}
