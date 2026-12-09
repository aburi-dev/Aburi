import { Injectable } from "@nestjs/common"
import { auditLog, checkouts, logger, tracer } from "./telemetry"

@Injectable()
export class CheckoutReporter {
  private readonly reported = new Set<string>()

  report(orderId: string, total: number) {
    tracer.startActiveSpan("checkout", (span) => {
      span.setAttribute("order.id", orderId)
      logger.child({ orderId }).info({ total }, "checkout")
      auditLog.info("checkout", { orderId, total })
      checkouts.add(1)
      this.reported.add(orderId)
      span.end()
    })
  }
}
