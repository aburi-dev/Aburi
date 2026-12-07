import { Injectable } from "@nestjs/common"
import { InjectRepository } from "@nestjs/typeorm"
import { DataSource, Repository } from "typeorm"
import { StockItem } from "./stock-item.entity"

@Injectable()
export class InventoryService {
  constructor(
    @InjectRepository(StockItem) private readonly items: Repository<StockItem>,
    private readonly dataSource: DataSource,
  ) {}

  async available(sku: string) {
    return await this.items.findOneBy({ sku })
  }

  async reserve(sku: string, quantity: number) {
    await this.dataSource.transaction(async (manager) => {
      await manager.decrement(StockItem, { sku }, "quantity", quantity)
    })
  }

  async lowStock(threshold: number) {
    const query = this.items.createQueryBuilder("item").where("item.quantity < :threshold", { threshold })
    return await query.getMany()
  }
}
