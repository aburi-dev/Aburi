import { Hono } from "hono"
import { ordersApp } from "./orders"

const app = new Hono().basePath("/api")

app.route("/orders", ordersApp)

export default app
