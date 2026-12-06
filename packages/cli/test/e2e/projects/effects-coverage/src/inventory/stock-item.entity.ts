import { Column, Entity, PrimaryColumn } from "typeorm"

@Entity()
export class StockItem {
  @PrimaryColumn()
  sku: string

  @Column()
  quantity: number
}
