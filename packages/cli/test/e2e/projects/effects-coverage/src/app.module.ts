import { Module } from "@nestjs/common"
import { HttpModule } from "@nestjs/axios"
import { EventEmitterModule } from "@nestjs/event-emitter"
import { TypeOrmModule } from "@nestjs/typeorm"
import { AuditRepository } from "./audit/audit.repository"
import { InventoryService } from "./inventory/inventory.service"
import { StockItem } from "./inventory/stock-item.entity"
import { OrderWebhook } from "./notifications/order-webhook"
import { OrdersController } from "./orders/orders.controller"
import { OrdersService } from "./orders/orders.service"
import { PaymentsClient } from "./payments/payments.client"
import { ShippingClient } from "./shipping/shipping.client"

@Module({
  imports: [EventEmitterModule.forRoot(), HttpModule, TypeOrmModule.forFeature([StockItem])],
  controllers: [OrdersController],
  providers: [
    OrdersService,
    AuditRepository,
    PaymentsClient,
    OrderWebhook,
    ShippingClient,
    InventoryService,
  ],
})
export class AppModule {}
