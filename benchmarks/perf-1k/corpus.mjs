import { mkdir, writeFile } from "node:fs/promises"
import { dirname, resolve } from "node:path"

/**
 * The performance reference corpus: a workspace of TypeScript files in Components of skewed size,
 * a mix of NestJS controllers, React components and plain modules, generated from templates so
 * that the same options always give the same bytes.
 */

export const DEFAULT_FILES = 1200

/** Relative sizes of the eight Components: the largest three times the median. */
const COMPONENT_WEIGHTS = [40, 19, 15, 14, 12, 9, 6, 5]

const COMPONENT_NAMES = [
  "billing",
  "catalog",
  "accounts",
  "orders",
  "shipping",
  "support",
  "analytics",
  "notifications",
]

/**
 * Every ten files hold three features of three files each (a store, a controller and a React
 * panel) and one shared utility: three controllers, three React components, four plain modules.
 */
const FEATURE_SHARE = 3
const FILES_PER_FEATURE = 3
const FILES_PER_SHARE = 10

const QUALIFIERS = [
  "active",
  "archived",
  "bulk",
  "daily",
  "draft",
  "external",
  "flagged",
  "internal",
  "linked",
  "monthly",
  "pending",
  "primary",
  "public",
  "queued",
  "recurring",
  "regional",
  "scheduled",
  "shared",
  "trial",
  "verified",
]

const NOUNS = [
  "account",
  "address",
  "adjustment",
  "allocation",
  "approval",
  "asset",
  "batch",
  "budget",
  "campaign",
  "carrier",
  "category",
  "charge",
  "contract",
  "coupon",
  "credit",
  "customer",
  "delivery",
  "deposit",
  "discount",
  "dispute",
  "document",
  "estimate",
  "event",
  "export",
  "feedback",
  "invoice",
  "item",
  "ledger",
  "license",
  "listing",
  "member",
  "message",
  "note",
  "offer",
  "order",
  "package",
  "partner",
  "payment",
  "payout",
  "plan",
  "policy",
  "price",
  "product",
  "profile",
  "quote",
  "rate",
  "receipt",
  "refund",
  "reminder",
  "report",
  "request",
  "reservation",
  "return",
  "review",
  "route",
  "schedule",
  "segment",
  "session",
  "shipment",
  "subscription",
]

const FIELD_POOL = [
  ["title", "string", '"untitled"'],
  ["amount", "number", "0"],
  ["quantity", "number", "1"],
  ["status", "string", '"open"'],
  ["owner", "string", '"system"'],
  ["priority", "number", "3"],
  ["currency", "string", '"EUR"'],
  ["region", "string", '"eu-west"'],
  ["archived", "boolean", "false"],
  ["dueDays", "number", "30"],
  ["notes", "string", '""'],
  ["score", "number", "0"],
]

const UTILITY_KINDS = ["pagination", "money", "dates", "validation", "retry", "text"]

/**
 * @param {{ files?: number, seed?: number }} [options]
 * @returns {{ files: { path: string, content: string }[], components: CorpusComponent[], declarations: number, config: object }}
 */
export function generateCorpus(options = {}) {
  const total = options.files ?? DEFAULT_FILES
  if (!Number.isInteger(total) || total < FILES_PER_SHARE * COMPONENT_WEIGHTS.length) {
    throw new Error(
      `The corpus needs a whole number of files, at least ${FILES_PER_SHARE * COMPONENT_WEIGHTS.length} (got ${total}).`,
    )
  }
  const random = seeded(options.seed ?? 1)
  const files = [rootManifest()]
  const components = []
  for (const [index, size] of componentSizes(total).entries()) {
    const name = COMPONENT_NAMES[index]
    const { sources, features } = generateComponent(name, size, random)
    components.push({
      id: `perf-${name}`,
      root: `packages/${name}`,
      files: sources.length,
      features,
    })
    files.push(componentManifest(name), ...sources)
  }
  return { files, components, declarations: exportedDeclarations(files), config: corpusConfig() }
}

// Each is a Symbol of the scan whatever else it keeps, so their count bounds the Symbols from below.
function exportedDeclarations(files) {
  let count = 0
  for (const { path, content } of files) {
    if (/\.tsx?$/.test(path)) count += content.match(EXPORTED_DECLARATION)?.length ?? 0
  }
  return count
}

const EXPORTED_DECLARATION =
  /^export (?:async )?(?:abstract )?(?:function|class|const|let|interface|type|enum) /gm

/**
 * @typedef {{ id: string, root: string, files: number, features: number }} CorpusComponent
 */

export async function writeCorpus(dir, files, config) {
  for (const file of [
    ...files,
    { path: "aburi.json", content: `${JSON.stringify(config, null, 2)}\n` },
  ]) {
    const path = resolve(dir, file.path)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, file.content)
  }
}

/**
 * Sizes in tens, the remainder going to the largest Component as utilities, so that every other
 * Component splits three, three and four to the file.
 */
export function componentSizes(total) {
  const shares = Math.floor(total / FILES_PER_SHARE)
  const weight = COMPONENT_WEIGHTS.reduce((sum, w) => sum + w, 0)
  const sizes = COMPONENT_WEIGHTS.map((w) => Math.max(1, Math.floor((shares * w) / weight)))
  let left = shares - sizes.reduce((sum, s) => sum + s, 0)
  for (let i = 0; left > 0; i = (i + 1) % sizes.length, left--) sizes[i] += 1
  sizes[0] += left
  const tens = sizes.map((s) => s * FILES_PER_SHARE)
  tens[0] += total - tens.reduce((sum, s) => sum + s, 0)
  return tens
}

function generateComponent(component, size, random) {
  const features = pickFeatures(Math.floor(size / FILES_PER_SHARE) * FEATURE_SHARE, random)
  const utilities = Array.from({ length: size - features.length * FILES_PER_FEATURE }, (_, i) => {
    const round = Math.floor(i / UTILITY_KINDS.length)
    return `${UTILITY_KINDS[i % UTILITY_KINDS.length]}${round === 0 ? "" : round + 1}`
  })
  const files = []
  for (const [index, feature] of features.entries()) {
    const shape = featureShape(feature, random)
    const utility = utilities[index % utilities.length]
    const dir = `packages/${component}/src/${shape.kebab}`
    files.push({ path: `${dir}/${shape.kebab}.store.ts`, content: storeModule(shape, utility) })
    files.push({
      path: `${dir}/${shape.kebab}.controller.ts`,
      content: controllerModule(shape, random),
    })
    files.push({ path: `${dir}/${shape.pascal}Panel.tsx`, content: reactComponent(shape, random) })
  }
  for (const [index, utility] of utilities.entries()) {
    files.push({
      path: `packages/${component}/src/shared/${utility}.ts`,
      content: utilityModule(utility, index, random),
    })
  }
  return { sources: files, features: features.length }
}

function pickFeatures(count, random) {
  const pairs = []
  for (const qualifier of QUALIFIERS) for (const noun of NOUNS) pairs.push([qualifier, noun])
  if (count > pairs.length) {
    throw new Error(`A Component of the corpus holds at most ${pairs.length} features.`)
  }
  for (let i = pairs.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[pairs[i], pairs[j]] = [pairs[j], pairs[i]]
  }
  return pairs.slice(0, count)
}

function featureShape([qualifier, noun], random) {
  const camel = `${qualifier}${capitalize(noun)}`
  const pascal = capitalize(camel)
  const fieldCount = 3 + Math.floor(random() * 5)
  const start = Math.floor(random() * FIELD_POOL.length)
  const fields = Array.from(
    { length: fieldCount },
    (_, i) => FIELD_POOL[(start + i * 5) % FIELD_POOL.length],
  )
  return {
    camel,
    pascal,
    kebab: `${qualifier}-${noun}`,
    route: `${qualifier}-${noun}s`,
    fields: dedupe(fields),
    limit: 20 + Math.floor(random() * 6) * 10,
  }
}

function storeModule(shape, utility) {
  const { pascal, camel, fields, limit } = shape
  const numeric = fields.filter(([, type]) => type === "number")
  const text = fields.filter(([, type]) => type === "string")
  const ranked = numeric[0]?.[0] ?? "id"
  return `import { ${utilityExport(utility)} } from "../shared/${utility}"

export interface ${pascal} {
  id: number
${fields.map(([name, type]) => `  ${name}: ${type}`).join("\n")}
  updatedAt: number
}

export type ${pascal}Input = Partial<Omit<${pascal}, "id" | "updatedAt">>

export interface ${pascal}Page {
  items: ${pascal}[]
  total: number
  page: number
}

const records = new Map<number, ${pascal}>()
let nextId = 1

export function list${pascal}s(page = 1, limit = ${limit}): ${pascal}Page {
  const all = [...records.values()].sort((a, b) => b.${ranked} - a.${ranked})
  const size = Math.min(Math.max(limit, 1), ${limit * 5})
  const start = (Math.max(page, 1) - 1) * size
  return { items: all.slice(start, start + size), total: all.length, page }
}

export function find${pascal}(id: number): ${pascal} | undefined {
  if (!Number.isInteger(id) || id <= 0) return undefined
  return records.get(id)
}

export function create${pascal}(input: ${pascal}Input): ${pascal} {
  const problems = validate${pascal}(input)
  if (problems.length > 0) {
    throw new Error(\`invalid ${camel}: \${problems.join(", ")}\`)
  }
  const created: ${pascal} = {
    id: nextId++,
${fields.map(([name, , fallback]) => `    ${name}: input.${name} ?? ${fallback},`).join("\n")}
    updatedAt: Date.now(),
  }
  records.set(created.id, created)
  return created
}

export function update${pascal}(id: number, input: ${pascal}Input): ${pascal} | undefined {
  const current = find${pascal}(id)
  if (current === undefined) return undefined
  const problems = validate${pascal}(input)
  if (problems.length > 0) {
    throw new Error(\`invalid ${camel} \${id}: \${problems.join(", ")}\`)
  }
  const updated = { ...current, ...input, updatedAt: Date.now() }
  records.set(id, updated)
  return updated
}

export function remove${pascal}(id: number): boolean {
  return records.delete(id)
}

export function validate${pascal}(input: ${pascal}Input): string[] {
  const problems: string[] = []
${numeric
  .map(
    ([
      name,
    ]) => `  if (input.${name} !== undefined && (Number.isNaN(input.${name}) || input.${name} < 0)) {
    problems.push("${name} must be a non-negative number")
  }`,
  )
  .join("\n")}
${text
  .map(
    ([name]) => `  if (input.${name} !== undefined && input.${name}.trim().length > 200) {
    problems.push("${name} is longer than 200 characters")
  }`,
  )
  .join("\n")}
  return problems
}

export function bulkCreate${pascal}s(inputs: readonly ${pascal}Input[]): { created: ${pascal}[]; rejected: number[] } {
  const created: ${pascal}[] = []
  const rejected: number[] = []
  for (const [index, input] of inputs.entries()) {
    if (validate${pascal}(input).length > 0) {
      rejected.push(index)
      continue
    }
    created.push(create${pascal}(input))
  }
  return { created, rejected }
}

export function export${pascal}s(): string {
  const header = ["id", ${fields.map(([name]) => `"${name}"`).join(", ")}, "updatedAt"]
  const rows = [...records.values()].map((record) =>
    [record.id, ${fields.map(([name]) => `record.${name}`).join(", ")}, record.updatedAt]
      .map((value) => String(value).replaceAll(",", " "))
      .join(","),
  )
  return [header.join(","), ...rows].join("\\n")
}

export function summarize${pascal}(record: ${pascal}): string {
  const parts = [\`#\${record.id}\`]
${text.map(([name]) => `  if (record.${name}.length > 0) parts.push(record.${name})`).join("\n")}
${numeric.map(([name]) => `  parts.push(\`${name} \${record.${name}}\`)`).join("\n")}
  return ${utilityCall(utility, 'parts.join(" · ")')}
}
`
}

function controllerModule(shape, random) {
  const { pascal, camel, route, kebab } = shape
  const extra = Math.floor(random() * 3)
  const actions = [
    `  @Get()
  findAll(@Query() query: ${pascal}Query): ${pascal}Page {
    const page = this.parseNumber(query.page, "page") ?? 1
    const limit = this.parseNumber(query.limit, "limit")
    return list${pascal}s(page, limit)
  }`,
    `  @Get("export")
  @Header("Content-Type", "text/csv")
  exportAll(): string {
    return export${pascal}s()
  }`,
    `  @Get(":id")
  findOne(@Param("id", ParseIntPipe) id: number): ${pascal} {
    const found = find${pascal}(id)
    if (found === undefined) throw new NotFoundException(\`${camel} \${id} not found\`)
    return found
  }`,
    `  @Post()
  @HttpCode(201)
  create(@Body() body: ${pascal}Input): ${pascal} {
    try {
      const created = create${pascal}(body)
      this.logger.log(\`created ${camel} \${created.id}\`)
      return created
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : String(error))
    }
  }`,
    `  @Post("bulk")
  @HttpCode(207)
  createMany(@Body() body: ${pascal}Input[]): { created: number[]; rejected: number[] } {
    if (!Array.isArray(body) || body.length > ${shape.limit * 5}) {
      throw new BadRequestException("expected at most ${shape.limit * 5} records")
    }
    const { created, rejected } = bulkCreate${pascal}s(body)
    this.logger.log(\`created \${created.length} ${camel} records, rejected \${rejected.length}\`)
    return { created: created.map((record) => record.id), rejected }
  }`,
    `  @Put(":id")
  update(@Param("id", ParseIntPipe) id: number, @Body() body: ${pascal}Input): ${pascal} {
    const updated = update${pascal}(id, body)
    if (updated === undefined) throw new NotFoundException(\`${camel} \${id} not found\`)
    return updated
  }`,
    `  @Delete(":id")
  @HttpCode(204)
  remove(@Param("id", ParseIntPipe) id: number): void {
    if (!remove${pascal}(id)) throw new NotFoundException(\`${camel} \${id} not found\`)
    this.logger.warn(\`removed ${camel} \${id}\`)
  }`,
  ]
  const extras = [
    `  @Get(":id/summary")
  summary(@Param("id", ParseIntPipe) id: number): { text: string } {
    return { text: summarize${pascal}(this.findOne(id)) }
  }`,
    `  @Post(":id/validate")
  @HttpCode(200)
  validate(@Body() body: ${pascal}Input): { valid: boolean; problems: string[] } {
    const problems = validate${pascal}(body)
    return { valid: problems.length === 0, problems }
  }`,
  ]
  return `import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Logger,
  NotFoundException,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
} from "@nestjs/common"
import {
  bulkCreate${pascal}s,
  create${pascal},
  export${pascal}s,
  find${pascal},
  list${pascal}s,
  remove${pascal},
  summarize${pascal},
  update${pascal},
  validate${pascal},
  type ${pascal},
  type ${pascal}Input,
  type ${pascal}Page,
} from "./${kebab}.store"

export interface ${pascal}Query {
  page?: string
  limit?: string
}

@Controller("${route}")
export class ${pascal}Controller {
  private readonly logger = new Logger(${pascal}Controller.name)

${[...actions, ...extras.slice(0, extra)].join("\n\n")}

  private parseNumber(value: string | undefined, name: string): number | undefined {
    if (value === undefined) return undefined
    const parsed = Number.parseInt(value, 10)
    if (Number.isNaN(parsed) || parsed < 1) {
      throw new BadRequestException(\`\${name} must be a positive number\`)
    }
    return parsed
  }
}
`
}

function reactComponent(shape, random) {
  const { pascal, camel, kebab, fields } = shape
  const label = fields.find(([, type]) => type === "string")?.[0] ?? "id"
  const sortable = fields.filter(([, type]) => type === "number").map(([name]) => name)
  const sortKeys = sortable.length > 0 ? sortable : ["id"]
  const editable = fields.filter(([, type]) => type !== "boolean")
  const withSort = random() < 0.6
  return `import { memo, useCallback, useEffect, useMemo, useState, type FormEvent } from "react"
import { summarize${pascal}, type ${pascal}, type ${pascal}Input } from "./${kebab}.store"

export interface ${pascal}PanelProps {
  items: readonly ${pascal}[]
  filter?: string
  onSelect?: (item: ${pascal}) => void
  onCreate?: (input: ${pascal}Input) => void
}

type SortKey = ${sortKeys.map((key) => `"${key}"`).join(" | ")}

interface ${pascal}RowProps {
  item: ${pascal}
  selected: boolean
  onChoose: (item: ${pascal}) => void
}

const ${pascal}Row = memo(function ${pascal}Row({ item, selected, onChoose }: ${pascal}RowProps) {
  return (
    <li className={selected ? "selected" : undefined} onClick={() => onChoose(item)}>
      <span className="${kebab}-id">#{item.id}</span> {summarize${pascal}(item)}
    </li>
  )
})

function ${pascal}Form({ onSubmit }: { onSubmit: (input: ${pascal}Input) => void }) {
  const [draft, setDraft] = useState<Record<string, string>>({})

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    onSubmit({
${editable
  .map(([name, type]) =>
    type === "number"
      ? `      ${name}: draft.${name} === undefined ? undefined : Number(draft.${name}),`
      : `      ${name}: draft.${name},`,
  )
  .join("\n")}
    })
    setDraft({})
  }

  return (
    <form className="${kebab}-form" onSubmit={submit}>
${editable
  .map(
    ([name, type]) => `      <label>
        ${name}
        <input
          type="${type === "number" ? "number" : "text"}"
          value={draft.${name} ?? ""}
          onChange={(event) => setDraft({ ...draft, ${name}: event.target.value })}
        />
      </label>`,
  )
  .join("\n")}
      <button type="submit">Add ${camel}</button>
    </form>
  )
}

export function ${pascal}Panel({ items, filter = "", onSelect, onCreate }: ${pascal}PanelProps) {
  const [query, setQuery] = useState(filter)
  const [selected, setSelected] = useState<number | null>(null)
  const [sortKey, setSortKey] = useState<SortKey>("${sortKeys[0]}")

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const matching = needle.length === 0
      ? [...items]
      : items.filter((item) => String(item.${label}).toLowerCase().includes(needle))
    return ${withSort ? "matching.sort((a, b) => b[sortKey] - a[sortKey])" : "matching"}
  }, [items, query${withSort ? ", sortKey" : ""}])

  useEffect(() => {
    if (selected !== null && !visible.some((item) => item.id === selected)) setSelected(null)
  }, [visible, selected])

  const choose = useCallback(
    (item: ${pascal}) => {
      setSelected(item.id)
      onSelect?.(item)
    },
    [onSelect],
  )

  if (items.length === 0) {
    return onCreate === undefined ? (
      <p className="${kebab}-empty">No ${camel} yet.</p>
    ) : (
      <${pascal}Form onSubmit={onCreate} />
    )
  }

  return (
    <section className="${kebab}-panel">
      <header>
        <input
          aria-label="Filter"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <select value={sortKey} onChange={(event) => setSortKey(event.target.value as SortKey)}>
${sortKeys.map((key) => `          <option value="${key}">${key}</option>`).join("\n")}
        </select>
      </header>
      <ul>
        {visible.map((item) => (
          <${pascal}Row key={item.id} item={item} selected={item.id === selected} onChoose={choose} />
        ))}
      </ul>
      <footer>
        {visible.length} of {items.length}
      </footer>
      {onCreate === undefined ? null : <${pascal}Form onSubmit={onCreate} />}
    </section>
  )
}
`
}

const UTILITY_EXPORTS = {
  pagination: "clampPage",
  money: "formatAmount",
  dates: "describeAge",
  validation: "requireText",
  retry: "withRetry",
  text: "truncate",
}

function utilityKind(utility) {
  return utility.replace(/\d+$/, "")
}

function utilityExport(utility) {
  return `${UTILITY_EXPORTS[utilityKind(utility)]}`
}

function utilityCall(utility, argument) {
  switch (utilityKind(utility)) {
    case "pagination":
      return `${argument}.slice(0, clampPage(1, 400))`
    case "money":
      return `${argument}.replace(/amount (\\d+)/, (_, value: string) => formatAmount(Number(value)))`
    case "dates":
      return `\`\${${argument}} (\${describeAge(record.updatedAt)})\``
    case "validation":
      return `requireText(${argument}, "summary")`
    case "retry":
      return `withRetry(() => ${argument}, 1)`
    default:
      return `truncate(${argument}, 120)`
  }
}

function utilityModule(utility, index, random) {
  const limit = 3 + Math.floor(random() * 5)
  switch (utilityKind(utility)) {
    case "pagination":
      return `export interface PageRequest {
  page: number
  limit: number
}

export function clampPage(page: number, pages: number): number {
  if (!Number.isFinite(page) || page < 1) return 1
  return Math.min(Math.floor(page), Math.max(pages, 1))
}

export function pageCount(total: number, limit: number): number {
  if (limit <= 0) throw new RangeError("limit must be positive")
  return Math.max(1, Math.ceil(total / limit))
}

export function pageWindow(request: PageRequest, total: number, width = ${limit}): number[] {
  const pages = pageCount(total, request.limit)
  const current = clampPage(request.page, pages)
  const first = Math.max(1, current - Math.floor(width / 2))
  const last = Math.min(pages, first + width - 1)
  const window: number[] = []
  for (let page = first; page <= last; page++) window.push(page)
  return window
}

export function offsetOf(request: PageRequest): number {
  return (clampPage(request.page, Number.MAX_SAFE_INTEGER) - 1) * request.limit
}
`
    case "money":
      return `const SYMBOLS: Record<string, string> = { EUR: "€", USD: "$", GBP: "£", JPY: "¥" }

export function formatAmount(minor: number, currency = "EUR"): string {
  const symbol = SYMBOLS[currency] ?? \`\${currency} \`
  const digits = currency === "JPY" ? 0 : 2
  const major = minor / 10 ** digits
  return \`\${symbol}\${major.toFixed(digits)}\`
}

export function addAmounts(amounts: readonly number[]): number {
  let total = 0
  for (const amount of amounts) {
    if (!Number.isInteger(amount)) throw new TypeError(\`not a minor-unit amount: \${amount}\`)
    total += amount
  }
  return total
}

export function splitAmount(minor: number, parts: number): number[] {
  if (parts <= 0) throw new RangeError("parts must be positive")
  const base = Math.floor(minor / parts)
  const shares = Array.from({ length: parts }, () => base)
  for (let i = 0; i < minor - base * parts; i++) shares[i % parts] += 1
  return shares
}

export function applyRate(minor: number, rate: number): number {
  return Math.round(minor * (1 + rate / ${limit * 10}))
}
`
    case "dates":
      return `const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

export function describeAge(timestamp: number, now = Date.now()): string {
  const elapsed = now - timestamp
  if (elapsed < MINUTE) return "just now"
  if (elapsed < HOUR) return \`\${Math.floor(elapsed / MINUTE)} min ago\`
  if (elapsed < DAY) return \`\${Math.floor(elapsed / HOUR)} h ago\`
  return \`\${Math.floor(elapsed / DAY)} d ago\`
}

export function addDays(timestamp: number, days: number): number {
  return timestamp + days * DAY
}

export function isOverdue(due: number, now = Date.now(), graceDays = ${limit}): boolean {
  return now > addDays(due, graceDays)
}

export function startOfDay(timestamp: number): number {
  const date = new Date(timestamp)
  date.setUTCHours(0, 0, 0, 0)
  return date.getTime()
}
`
    case "validation":
      return `export class ValidationError extends Error {
  constructor(
    readonly field: string,
    message: string,
  ) {
    super(\`\${field}: \${message}\`)
  }
}

export function requireText(value: string, field: string, max = ${limit * 40}): string {
  const trimmed = value.trim()
  if (trimmed.length === 0) throw new ValidationError(field, "must not be empty")
  if (trimmed.length > max) throw new ValidationError(field, \`must be at most \${max} characters\`)
  return trimmed
}

export function requireRange(value: number, field: string, min: number, max: number): number {
  if (Number.isNaN(value)) throw new ValidationError(field, "must be a number")
  if (value < min || value > max) {
    throw new ValidationError(field, \`must be between \${min} and \${max}\`)
  }
  return value
}

export function collectErrors(checks: readonly (() => unknown)[]): ValidationError[] {
  const errors: ValidationError[] = []
  for (const check of checks) {
    try {
      check()
    } catch (error) {
      if (error instanceof ValidationError) errors.push(error)
      else throw error
    }
  }
  return errors
}
`
    case "retry":
      return `export interface RetryOptions {
  attempts: number
  delayMs: number
}

const DEFAULTS: RetryOptions = { attempts: ${limit}, delayMs: ${index * 10 + 50} }

export function withRetry<T>(task: () => T, attempts = DEFAULTS.attempts): T {
  let lastError: unknown
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return task()
    } catch (error) {
      lastError = error
    }
  }
  throw lastError
}

export async function withRetryAsync<T>(
  task: () => Promise<T>,
  options: Partial<RetryOptions> = {},
): Promise<T> {
  const { attempts, delayMs } = { ...DEFAULTS, ...options }
  let lastError: unknown
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await task()
    } catch (error) {
      lastError = error
      await new Promise((resolve) => setTimeout(resolve, delayMs * attempt))
    }
  }
  throw lastError
}
`
    default:
      return `export function truncate(text: string, max = ${limit * 20}): string {
  if (text.length <= max) return text
  return \`\${text.slice(0, Math.max(0, max - 1))}…\`
}

export function slugify(text: string): string {
  return text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

export function pluralize(count: number, singular: string, plural = \`\${singular}s\`): string {
  return \`\${count} \${count === 1 ? singular : plural}\`
}

export function initials(name: string): string {
  const words = name.split(/\\s+/).filter((word) => word.length > 0)
  if (words.length === 0) return "?"
  return words
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? "")
    .join("")
}
`
  }
}

function rootManifest() {
  return {
    path: "package.json",
    content: `${JSON.stringify({ name: "aburi-perf-1k", private: true, workspaces: ["packages/*"] }, null, 2)}\n`,
  }
}

function componentManifest(name) {
  return {
    path: `packages/${name}/package.json`,
    content: `${JSON.stringify(
      {
        name: `@perf/${name}`,
        version: "0.0.0",
        private: true,
        dependencies: { "@nestjs/common": "^11.0.0", "@nestjs/core": "^11.0.0", react: "^19.0.0" },
      },
      null,
      2,
    )}\n`,
  }
}

function corpusConfig() {
  return {
    $schema: "https://aburi.dev/schema/aburi.config.v1.json",
    languages: ["@aburi/lang-typescript"],
    frameworks: ["@aburi/framework-nestjs", "@aburi/framework-react"],
  }
}

function capitalize(word) {
  return `${word[0].toUpperCase()}${word.slice(1)}`
}

function dedupe(fields) {
  const seen = new Set()
  return fields.filter(([name]) => !seen.has(name) && seen.add(name))
}

/** mulberry32: small, fast, and the same sequence on every platform. */
function seeded(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
