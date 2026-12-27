import { products } from "./catalog.mongo"

export async function inStock(tag: string) {
  return products.find({ tag, stock: { $gt: 0 } }).sort({ name: 1 }).toArray()
}

export async function retire(sku: string): Promise<void> {
  await products.updateOne({ sku }, { $set: { retired: true } })
}
