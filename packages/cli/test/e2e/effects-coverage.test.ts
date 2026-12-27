import { readFile } from "node:fs/promises"
import { dirname, resolve } from "node:path"
import { commitAll, editFile, git, initRepository, recordingLogger } from "@aburi/test-support"
import type { IR } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { EXIT, readIR, runDiff, runScan } from "../../src"
import { useFixtureCheckout } from "./project"

const fixture = useFixtureCheckout("effects-coverage")

function attributed(ir: IR): string[] {
  return ir.symbols.flatMap((symbol) =>
    symbol.effects
      .filter((effect) => effect.propagated !== true)
      .map(
        (effect) =>
          `${symbol.name}: ${effect.id} \`${effect.target}\` (L${effect.line}) [${effect.plugin}] ${effect.confidence} ${effect.derivedBy}`,
      ),
  )
}

/** Each entry's effect lines detected in its body, by sign; a propagated one names its callee. */
function effectRows(report: string): Record<string, string[]> {
  const rows: Record<string, string[]> = {}
  let symbol = ""
  for (const line of report.split("\n")) {
    const heading = /^### `(.+?)`/.exec(line)?.[1]
    if (heading !== undefined) symbol = heading
    const effect = /^([-+]) effect +(.*)$/.exec(line)
    if (effect === null || line.includes("  via ")) continue
    rows[symbol] = [...(rows[symbol] ?? []), `${effect[1]} ${effect[2]}`]
  }
  return rows
}

/** Every line of a Symbol's diff block, its label's padding read as one space. */
function blockOf(report: string, name: string): string[] {
  const rows: string[] = []
  let inside = false
  for (const line of report.split("\n")) {
    const heading = /^### `(.+?)`/.exec(line)?.[1]
    if (heading !== undefined || line.startsWith("## ")) inside = heading === name
    else if (inside && /^[-+] /.test(line)) rows.push(line.replace(/^([-+]) (\S+) +/, "$1 $2 "))
  }
  return rows
}

/** The calls each Symbol of the files under `folder` keeps, by its name. */
function keptCalls(ir: IR, folder: string): Record<string, string[]> {
  return Object.fromEntries(
    ir.symbols
      .filter((symbol) => symbol.id.startsWith(`ts:${folder}`))
      .map((symbol) => [symbol.name, symbol.calls.map((call) => call.target)]),
  )
}

const rewrite = (file: string, from: string, to: string) =>
  editFile(resolve(fixture.root, file), from, to)

describe("aburi scan — a project that calls into every shipped effects plugin", () => {
  it("attributes each call to the plugin that models it, with its evidence, and drops each call into a logger or a tracer", async () => {
    const log = recordingLogger()
    const report = await runScan({
      cwd: fixture.root,
      outputDir: resolve(dirname(fixture.root), "scan"),
      format: "json",
      incidents: { warn: log.warn },
    })

    const ir = await readIR(report.irPath ?? "")
    expect(report.exitCode).toBe(EXIT.SUCCESS)
    expect(log.warnings).toEqual([])
    expect(keptCalls(ir, "src/telemetry/")).toEqual({
      CheckoutReporter: ["Set"],
      "CheckoutReporter.report": ["this.reported.add"],
      auditLog: [],
      checkouts: [],
      logger: [],
      tracer: [],
    })
    expect(attributed(ir)).toEqual([
      "AuditRepository.forget: db.write `this.db.delete` (L22) [effects-drizzle] high effects-plugin:drizzle:write",
      "AuditRepository.history: db.read `this.db.select` (L18) [effects-drizzle] high effects-plugin:drizzle:read",
      "AuditRepository.record: db.write `this.db.insert` (L14) [effects-drizzle] high effects-plugin:drizzle:write",
      "expiredEntries: db.read `gateway.select` (L6) [effects-drizzle] medium effects-plugin:drizzle:read",
      "CartCache.add: x-redis:write `redis.hincrby` (L11) [effects-redis] high effects-plugin:redis:hincrby:cart:*",
      "CartCache.add: event.publish `redis.publish` (L12) [effects-redis] high effects-plugin:redis:publish:cart.updated",
      "CartCache.lines: x-redis:read `redis.hgetall` (L7) [effects-redis] high effects-plugin:redis:hgetall:cart:*",
      "inStock: db.read `products.find` (L4) [effects-mongodb] high effects-plugin:mongodb:read:products",
      "retire: db.write `products.updateOne` (L8) [effects-mongodb] high effects-plugin:mongodb:write:products",
      "database: env.read `process.env.DATABASE_URL` (L5) [effects-node] high effects-plugin:node:process.env:DATABASE_URL",
      "InventoryService.available: db.read `this.items.findOneBy` (L14) [effects-typeorm] high effects-plugin:typeorm:read",
      "InventoryService.lowStock: db.read `query.getMany` (L25) [effects-typeorm] high effects-plugin:typeorm:read",
      "InventoryService.reserve: db.transaction `this.dataSource.transaction` (L18) [effects-typeorm] high effects-plugin:typeorm:tx",
      "InventoryService.reserve: db.write `manager.decrement` (L19) [effects-typeorm] high effects-plugin:typeorm:write",
      "post: db.transaction `connection.query` (L8) [effects-sql] high effects-plugin:sql:tx",
      "post: db.write `connection.query` (L9) [effects-sql] high effects-plugin:sql:write",
      "reverse: db.write `pool.query` (L17) [effects-sql] high effects-plugin:sql:write",
      "LoyaltyLedger.award: db.transaction `loyalty.transaction` (L10) [effects-kysely] high effects-plugin:kysely:tx",
      "LoyaltyLedger.award: db.write `trx.insertInto` (L11) [effects-kysely] high effects-plugin:kysely:write:points",
      "LoyaltyLedger.award: time.now `Date` (L11) [effects-node] high effects-plugin:node:Date",
      "LoyaltyLedger.balance: db.read `loyalty.selectFrom` (L6) [effects-kysely] high effects-plugin:kysely:read:points",
      "LoyaltyLedger.expire: db.write `sql` (L16) [effects-kysely] high effects-plugin:kysely:write:*",
      "OrderWebhook.notify: network.http `fetch` (L7) [effects-fetch] high effects-plugin:fetch:POST:https://hooks.example.com/orders/*",
      "OrderWebhook.reachable: network.http `request` (L14) [effects-fetch] high effects-plugin:fetch:HEAD:https://hooks.example.com/health",
      "ReceiptMailer.send: queue.publish `this.receipts.add` (L10) [effects-bullmq] high effects-plugin:bullmq:publish:*:receipt",
      "startReceiptWorker: queue.consume `Worker` (L4) [effects-bullmq] high effects-plugin:bullmq:consume:receipts",
      "OrdersService.cancel: db.read `prisma.order.findUniqueOrThrow` (L37) [effects-prisma] high effects-plugin:prisma:read",
      "OrdersService.cancel: db.transaction `prisma.$transaction` (L39) [effects-prisma] high effects-plugin:prisma:tx",
      "OrdersService.cancel: db.write `prisma.order.update` (L40) [effects-prisma] high effects-plugin:prisma:write",
      "OrdersService.cancel: db.write `prisma.orderLine.deleteMany` (L41) [effects-prisma] high effects-plugin:prisma:write",
      "OrdersService.cancel: event.publish `this.eventBus.emit` (L44) [effects-nest] high effects-plugin:nest:eventBus.emit:order.cancelled",
      "OrdersService.create: db.write `prisma.order.create` (L20) [effects-prisma] high effects-plugin:prisma:write",
      "OrdersService.create: db.write `prisma.order.update` (L22) [effects-prisma] high effects-plugin:prisma:write",
      "OrdersService.create: event.publish `this.eventBus.emit` (L24) [effects-nest] high effects-plugin:nest:eventBus.emit:order.created",
      "OrdersService.find: db.read `prisma.order.findUnique` (L29) [effects-prisma] high effects-plugin:prisma:read",
      "OrdersService.list: db.read `prisma.order.findMany` (L33) [effects-prisma] high effects-plugin:prisma:read",
      "OrdersService.purge: db.write `prisma.order.delete` (L48) [effects-prisma] high effects-plugin:prisma:write",
      "PaymentsClient.charge: network.rpc `client.payments.charge.mutate` (L12) [effects-trpc] high effects-plugin:trpc:mutation:payments.charge",
      "PaymentsClient.refund: network.rpc `client.payments.refund.mutate` (L16) [effects-trpc] high effects-plugin:trpc:mutation:payments.refund",
      "PaymentsClient.status: network.rpc `client.payments.status.query` (L20) [effects-trpc] high effects-plugin:trpc:query:payments.status",
      "client: env.read `process.env.PAYMENTS_URL` (L6) [effects-node] high effects-plugin:node:process.env:PAYMENTS_URL",
      "bucket: env.read `process.env.EXPORT_BUCKET` (L8) [effects-node] high effects-plugin:node:process.env:EXPORT_BUCKET",
      "exportSales: fs.read `readFile` (L11) [effects-node] high effects-plugin:node:fs.readFile:templates/sales.csv",
      "exportSales: random `randomUUID` (L12) [effects-node] high effects-plugin:node:crypto.randomUUID",
      "exportSales: fs.write `writeFile` (L13) [effects-node] high effects-plugin:node:fs.writeFile:*",
      "exportSales: process.spawn `run` (L14) [effects-node] high effects-plugin:node:child_process.exec:aws s3 cp * s3://*/",
      "runNightly: time.timer `setInterval` (L19) [effects-node] high effects-plugin:node:setInterval",
      "runNightly: time.now `Date` (L19) [effects-node] high effects-plugin:node:Date",
      "runNightly: process.signal `process.on` (L20) [effects-node] high effects-plugin:node:process.on:SIGTERM",
      "runNightly: process.exit `process.exit` (L20) [effects-node] high effects-plugin:node:process.exit:0",
      "refund: network.http `stripe.refunds.create` (L14) [effects-stripe] high effects-plugin:stripe:refunds.create",
      "refund: db.write `supabase.from.update` (L15) [effects-supabase] high effects-plugin:supabase:write:returns",
      "sendLabel: storage.write `s3.send` (L19) [effects-aws] high effects-plugin:aws:s3.PutObject:labels",
      "sendLabel: email.send `transporter.sendMail` (L20) [effects-mail] high effects-plugin:mail:nodemailer.transporter.sendMail",
      "sendLabel: network.ws `desk.to.emit` (L21) [effects-socketio] high effects-plugin:socketio:emit:labelled",
      "ReviewsService.forOrder: db.read `this.reviews.find` (L19) [effects-mongoose] high effects-plugin:mongoose:read",
      "ReviewsService.post: db.write `review.save` (L15) [effects-mongoose] medium effects-plugin:mongoose:write",
      "ReviewsService.retract: db.transaction `this.connection.transaction` (L23) [effects-mongoose] high effects-plugin:mongoose:tx",
      "ReviewsService.retract: db.write `this.reviews.deleteMany` (L24) [effects-mongoose] high effects-plugin:mongoose:write",
      "carrier: env.read `process.env.CARRIER_URL` (L3) [effects-node] high effects-plugin:node:process.env:CARRIER_URL",
      "ShippingClient.quote: network.http `this.http.post` (L11) [effects-axios] high effects-plugin:axios:POST:https://rates.example.com/quotes",
      "ShippingClient.track: network.http `carrier.get` (L15) [effects-axios] high effects-plugin:axios:GET:*/shipments/*",
      "rate: db.write `Supplier.update` (L10) [effects-sequelize] high effects-plugin:sequelize:write",
      "rate: queue.publish `producer.send` (L11) [effects-messaging] high effects-plugin:messaging:publish:supplier-rated",
      "receive: queue.consume `channel.consume` (L15) [effects-messaging] high effects-plugin:messaging:consume:deliveries",
      "receive: db.write `deliveries` (L16) [effects-knex] high effects-plugin:knex:write:deliveries",
    ])
  })
})

describe("aburi diff — one edited call per effects plugin", () => {
  it("reports each effect the edit added or removed, on the Symbol that makes the call, with no line for its logging and tracing", async () => {
    await initRepository(fixture.root)
    await commitAll(fixture.root, "base")
    await git(["checkout", "-q", "-b", "edit"], fixture.root)
    await rewrite(
      "src/orders/orders.service.ts",
      "await prisma.order.delete({ where: { id } })",
      'await prisma.order.update({ where: { id }, data: { status: "purged" } })',
    )
    await rewrite(
      "src/orders/orders.service.ts",
      '    this.eventBus.emit("order.cancelled", { orderId: id })\n',
      "",
    )
    await rewrite(
      "src/audit/audit.repository.ts",
      "await this.db.delete(auditLog)",
      'await this.db.update(auditLog).set({ action: "forgotten" })',
    )
    await rewrite(
      "src/payments/payments.client.ts",
      "client.payments.status.query",
      "client.payments.lookup.query",
    )
    await rewrite(
      "src/notifications/order-webhook.ts",
      'const { statusCode } = await request("https://hooks.example.com/health", { method: "HEAD" })',
      'const { status: statusCode } = await fetch("https://hooks.example.com/health", { method: "HEAD" })',
    )
    await rewrite("src/shipping/shipping.client.ts", "carrier.get(", "carrier.delete(")
    await rewrite(
      "src/inventory/inventory.service.ts",
      "this.items.findOneBy({ sku })",
      "this.items.exists({ where: { sku } })",
    )
    await rewrite(
      "src/loyalty/loyalty.ledger.ts",
      'trx.insertInto("points").values({ order_id: orderId, amount, created_at: new Date() })',
      'trx.updateTable("points").set({ amount }).where("order_id", "=", orderId)',
    )
    await rewrite(
      "src/reviews/reviews.service.ts",
      "this.reviews.deleteMany({ orderId })",
      "this.reviews.updateMany({ orderId }, { stars: 0 })",
    )
    await rewrite(
      "src/notifications/receipt-mailer.ts",
      'this.receipts.add("receipt", { orderId, email }, { attempts: 3 })',
      'this.receipts.addBulk([{ name: "receipt", data: { orderId, email } }])',
    )
    await rewrite(
      "src/cart/cart.cache.ts",
      `redis.hincrby(\`cart:\${cartId}\`, sku, quantity)`,
      `redis.hset(\`cart:\${cartId}\`, sku, quantity)`,
    )
    await rewrite(
      "src/audit/audit.retention.ts",
      "gateway.select().from(auditLog)",
      "gateway.delete(auditLog)",
    )
    await rewrite(
      "src/telemetry/checkout.reporter.ts",
      'span.setAttribute("order.id", orderId)',
      'span.setAttributes({ "order.id": orderId, "order.total": total })',
    )
    await rewrite("src/telemetry/checkout.reporter.ts", "}).info({ total }", "}).warn({ total }")
    await rewrite("src/telemetry/checkout.reporter.ts", "auditLog.info(", "auditLog.warn(")
    await rewrite(
      "src/telemetry/checkout.reporter.ts",
      "      this.reported.add(orderId)\n",
      "      if (total > 0) this.reported.add(orderId)\n",
    )
    await rewrite(
      "src/ledger/ledger.store.ts",
      "DELETE FROM ledger WHERE entry_id = $1",
      "DELETE FROM ledger",
    )
    await rewrite("src/returns/returns.desk.ts", ", { idempotencyKey: returnId }", "")
    await rewrite("src/returns/returns.desk.ts", '.eq("id", returnId)', "")
    await rewrite("src/returns/returns.desk.ts", "Body: label }", 'Body: label, ACL: "private" }')
    await rewrite("src/returns/returns.desk.ts", "{ to, subject", "{ to, bcc: to, subject")
    await rewrite("src/returns/returns.desk.ts", "desk.to(returnId).emit", "desk.emit")
    await rewrite("src/suppliers/suppliers.sync.ts", "{ id: supplierId }", "{}")
    await rewrite("src/suppliers/suppliers.sync.ts", "{ key: supplierId }", "{ value: supplierId }")
    await rewrite("src/suppliers/suppliers.sync.ts", ".where({ supplierId })", "")
    await rewrite("src/catalog/catalog.search.ts", "products.updateOne(", "products.updateMany(")
    await rewrite("src/reports/sales-export.ts", "EXPORT_BUCKET", "SALES_BUCKET")
    await rewrite(
      "src/reports/sales-export.ts",
      "{ readFile, writeFile }",
      "{ cp, readFile, writeFile }",
    )
    await rewrite(
      "src/reports/sales-export.ts",
      `run(\`aws s3 cp \${file} s3://\${bucket}/\`)`,
      `cp(file, \`/mnt/\${bucket}/sales.csv\`)`,
    )
    await commitAll(fixture.root, "edit")

    const log = recordingLogger()
    const report = await runDiff({
      cwd: fixture.root,
      refSpec: "main..edit",
      outputDir: resolve(dirname(fixture.root), "diff"),
      warn: log.warn,
    })

    expect(report.exitCode).toBe(EXIT.SUCCESS)
    expect(report.faultedScans).toEqual([])
    expect(log.warnings).toEqual([])
    const diffMd = await readFile(report.diffMdPath ?? "", "utf8")
    expect(effectRows(diffMd)).toEqual({
      "AuditRepository.forget": [
        "- db.write this.db.delete (where)  base L22 [effects-drizzle]",
        "+ db.write this.db.update (where)  L22 [effects-drizzle]",
      ],
      "CartCache.add": [
        "- x-redis:write redis.hincrby  base L11 [effects-redis]",
        "+ x-redis:write redis.hset  L11 [effects-redis]",
      ],
      "InventoryService.available": [
        "- db.read this.items.findOneBy  base L14 [effects-typeorm]",
        "+ db.read this.items.exists  L14 [effects-typeorm]",
      ],
      "LoyaltyLedger.award": [
        "- db.write trx.insertInto  base L11 [effects-kysely]",
        "- time.now Date  base L11 [effects-node]",
        "+ db.write trx.updateTable (where)  L11 [effects-kysely]",
      ],
      "OrderWebhook.reachable": [
        "- network.http request  base L14 [effects-fetch]",
        "+ network.http fetch  L14 [effects-fetch]",
      ],
      "OrdersService.cancel": ["- event.publish this.eventBus.emit  base L44 [effects-nest]"],
      "OrdersService.purge": [
        "- db.write prisma.order.delete (where.id)  base L48 [effects-prisma]",
        "+ db.write prisma.order.update (data.status, where.id)  L47 [effects-prisma]",
      ],
      "PaymentsClient.status": [
        "- network.rpc client.payments.status.query → tRPC query payments.status  base L20 [effects-trpc]",
        "+ network.rpc client.payments.lookup.query → tRPC query payments.lookup  L20 [effects-trpc]",
      ],
      "ReceiptMailer.send": [
        "- queue.publish this.receipts.add  base L10 [effects-bullmq]",
        "+ queue.publish this.receipts.addBulk  L10 [effects-bullmq]",
      ],
      "ReviewsService.retract": [
        "- db.write this.reviews.deleteMany  base L24 [effects-mongoose]",
        "+ db.write this.reviews.updateMany  L24 [effects-mongoose]",
      ],
      "ShippingClient.track": [
        "- network.http carrier.get → HTTP GET */shipments/*  base L15 [effects-axios]",
        "+ network.http carrier.delete → HTTP DELETE */shipments/*  L15 [effects-axios]",
      ],
      bucket: [
        "- env.read process.env.EXPORT_BUCKET  base L8 [effects-node]",
        "+ env.read process.env.SALES_BUCKET  L8 [effects-node]",
      ],
      expiredEntries: [
        "- db.read gateway.select (where)  base L6 [effects-drizzle] ⚠ medium",
        "+ db.write gateway.delete (where)  L6 [effects-drizzle] ⚠ medium",
      ],
      exportSales: [
        "- process.spawn run  base L14 [effects-node]",
        "+ fs.write cp  L14 [effects-node]",
      ],
      rate: [
        "- db.write Supplier.update (…, where.id)  base L10 [effects-sequelize]",
        "+ db.write Supplier.update (…)  L10 [effects-sequelize]",
        "- queue.publish producer.send (messages.key)  base L11 [effects-messaging]",
        "+ queue.publish producer.send (messages.value)  L11 [effects-messaging]",
      ],
      receive: [
        "- db.write deliveries (…, where.supplierId)  base L16 [effects-knex]",
        "+ db.write deliveries (…)  L16 [effects-knex]",
      ],
      refund: [
        "- network.http stripe.refunds.create (…, idempotencyKey)  base L14 [effects-stripe]",
        "+ network.http stripe.refunds.create (…)  L14 [effects-stripe]",
        "- db.write supabase.from.update (…, eq)  base L15 [effects-supabase]",
        "+ db.write supabase.from.update (…)  L15 [effects-supabase]",
      ],
      sendLabel: [
        "- network.ws desk.to.emit (returnId, to)  base L21 [effects-socketio]",
        "- storage.write s3.send (…)  base L19 [effects-aws]",
        "+ storage.write s3.send (…, ACL)  L19 [effects-aws]",
        "- email.send transporter.sendMail (…)  base L20 [effects-mail]",
        "+ email.send transporter.sendMail (…, bcc)  L20 [effects-mail]",
        "+ network.ws desk.emit (returnId)  L21 [effects-socketio]",
      ],
      retire: [
        "- db.write products.updateOne (filter.sku, update.$set.retired)  base L8 [effects-mongodb]",
        "+ db.write products.updateMany (filter.sku, update.$set.retired)  L8 [effects-mongodb]",
      ],
      reverse: [
        "- db.write pool.query (…, where)  base L17 [effects-sql]",
        "+ db.write pool.query (…)  L17 [effects-sql]",
      ],
    })
    expect(blockOf(diffMd, "CheckoutReporter.report")).toEqual(["+ branch total > 0  L14"])
  })
})
