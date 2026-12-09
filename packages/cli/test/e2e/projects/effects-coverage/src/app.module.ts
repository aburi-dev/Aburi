import { Module } from "@nestjs/common"
import { HttpModule } from "@nestjs/axios"
import { BullModule } from "@nestjs/bullmq"
import { EventEmitterModule } from "@nestjs/event-emitter"
import { MongooseModule } from "@nestjs/mongoose"
import { TypeOrmModule } from "@nestjs/typeorm"
import { AuditRepository } from "./audit/audit.repository"
import { CartCache } from "./cart/cart.cache"
import { InventoryService } from "./inventory/inventory.service"
import { StockItem } from "./inventory/stock-item.entity"
import { OrderWebhook } from "./notifications/order-webhook"
import { ReceiptMailer } from "./notifications/receipt-mailer"
import { OrdersController } from "./orders/orders.controller"
import { OrdersService } from "./orders/orders.service"
import { PaymentsClient } from "./payments/payments.client"
import { Review, ReviewSchema } from "./reviews/review.schema"
import { ReviewsService } from "./reviews/reviews.service"
import { ShippingClient } from "./shipping/shipping.client"
import { CheckoutReporter } from "./telemetry/checkout.reporter"

@Module({
  imports: [
    EventEmitterModule.forRoot(),
    HttpModule,
    TypeOrmModule.forFeature([StockItem]),
    MongooseModule.forFeature([{ name: Review.name, schema: ReviewSchema }]),
    BullModule.registerQueue({ name: "receipts" }),
  ],
  controllers: [OrdersController],
  providers: [
    OrdersService,
    AuditRepository,
    PaymentsClient,
    OrderWebhook,
    ShippingClient,
    InventoryService,
    ReviewsService,
    ReceiptMailer,
    CartCache,
    CheckoutReporter,
  ],
})
export class AppModule {}
