import type { Channel } from "amqplib"
import { Kafka } from "kafkajs"
import knex from "knex"
import { Supplier } from "./supplier.model"

const deliveries = knex({ client: "pg" })
const producer = new Kafka({ brokers: ["localhost:9092"] }).producer()

export async function rate(supplierId: string, rating: number): Promise<void> {
  await Supplier.update({ rating }, { where: { id: supplierId } })
  await producer.send({ topic: "supplier-rated", messages: [{ key: supplierId }] })
}

export async function receive(channel: Channel, supplierId: string): Promise<void> {
  await channel.consume("deliveries", async (message) => {
    await deliveries("deliveries").where({ supplierId }).update({ received: true })
    channel.ack(message)
  })
}
