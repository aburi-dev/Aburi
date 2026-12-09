import { metrics, trace } from "@opentelemetry/api"
import pino from "pino"
import winston from "winston"

export const logger = pino({ level: "info" })

export const auditLog = winston.createLogger({
  format: winston.format.combine(winston.format.timestamp(), winston.format.json()),
  transports: [new winston.transports.Console()],
})

export const tracer = trace.getTracer("orders")

export const checkouts = metrics.getMeter("orders").createCounter("orders.checkouts")
