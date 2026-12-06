import { Module } from "@nestjs/common"
import { HttpModule } from "@nestjs/axios"
import { EventEmitterModule } from "@nestjs/event-emitter"
import { AuditRepository } from "./audit/audit.repository"
import { OrderWebhook } from "./notifications/order-webhook"
import { OrdersController } from "./orders/orders.controller"
import { OrdersService } from "./orders/orders.service"
import { PaymentsClient } from "./payments/payments.client"
import { ShippingClient } from "./shipping/shipping.client"

@Module({
  imports: [EventEmitterModule.forRoot(), HttpModule],
  controllers: [OrdersController],
  providers: [OrdersService, AuditRepository, PaymentsClient, OrderWebhook, ShippingClient],
})
export class AppModule {}
