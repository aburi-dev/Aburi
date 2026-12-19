// The page's figures are plain HTML sized in percent and styled by the theme, written when the
// site is built: they need no script, read at any width, and follow the light and dark themes.

export interface Row {
  readonly label: string
  /** Text at the end of the row, a value people can read without hovering. */
  readonly value: string
}

export interface BarRow extends Row {
  /** One bar per series, in legend order; null leaves that series' bar out of the row. */
  readonly bars: readonly (Bar | null)[]
}

export interface Bar {
  readonly value: number
  readonly title: string
}

export interface SpanRow extends Row {
  readonly from: number
  readonly to: number
  readonly title: string
}

export interface StackRow extends Row {
  /** One part per key, in key order. */
  readonly parts: readonly number[]
  readonly title: string
}

export interface Reference {
  readonly value: number
  readonly label: string
}

export interface Key {
  readonly label: string
  /** The series slot whose colour the theme gives it: 1 to 6, 0 for context, 7 for a past value. */
  readonly slot: number
}

export interface Axis {
  readonly format: (value: number) => string
  readonly unit: string
}

/** Horizontal bars, one row per item, a series per bar, and an optional dashed reference. */
export function barFigure(options: {
  readonly label: string
  readonly keys: readonly Key[]
  readonly rows: readonly BarRow[]
  readonly axis: Axis
  readonly reference?: Reference
}): string {
  const values = options.rows.flatMap((row) => row.bars.map((bar) => bar?.value ?? 0))
  const ticks = niceTicks(Math.max(...values, options.reference?.value ?? 0))
  const top = ticks.at(-1) ?? 1
  const rows = options.rows.map((row) => {
    const bars = row.bars.map((bar, index) => {
      if (bar === null) return `<span class="bench-bar bench-empty"></span>`
      const key = options.keys[index]
      const over = options.reference !== undefined && bar.value > options.reference.value
      const classes = ["bench-bar", `bench-s${key?.slot ?? 1}`, over ? "bench-over" : ""]
      return `<span class="${classes.join(" ").trim()}" style="width:${percent(bar.value, top)}" title="${escapeHtml(bar.title)}"></span>`
    })
    const track = `${grid(ticks, top)}${referenceLine(options.reference, top)}${bars.join("")}`
    return chartRow(row, `bench-bars`, track)
  })
  return figure(
    options.label,
    options.keys,
    rows,
    axisRow(ticks, top, options.axis, options.reference),
  )
}

/** A dot for where each row started, joined to a dot for where it ended. */
export function spanFigure(options: {
  readonly label: string
  readonly keys: readonly [Key, Key]
  readonly rows: readonly SpanRow[]
  readonly axis: Axis
}): string {
  const ticks = niceTicks(Math.max(...options.rows.flatMap((row) => [row.from, row.to])))
  const top = ticks.at(-1) ?? 1
  const [from, to] = options.keys
  const rows = options.rows.map((row) => {
    const left = Math.min(row.from, row.to)
    const link = `<span class="bench-link" style="left:${percent(left, top)};width:${percent(Math.abs(row.to - row.from), top)}"></span>`
    const dots = [
      `<span class="bench-dot bench-s${from.slot}" style="left:${percent(row.from, top)}"></span>`,
      `<span class="bench-dot bench-s${to.slot}" style="left:${percent(row.to, top)}"></span>`,
    ].join("")
    return chartRow(row, "bench-spans", `${grid(ticks, top)}${link}${dots}`, row.title)
  })
  return figure(options.label, options.keys, rows, axisRow(ticks, top, options.axis))
}

/** Each row split into parts that sum to its whole. */
export function stackFigure(options: {
  readonly label: string
  readonly keys: readonly Key[]
  readonly rows: readonly StackRow[]
}): string {
  const rows = options.rows.map((row) => {
    const whole = row.parts.reduce((sum, part) => sum + part, 0)
    const parts = row.parts
      .map((part, index) =>
        part === 0
          ? ""
          : `<span class="bench-part bench-s${options.keys[index]?.slot ?? 1}" style="width:${percent(part, whole)}"></span>`,
      )
      .join("")
    return chartRow(row, "bench-stack", parts, row.title)
  })
  const axis = { format: (value: number) => `${value}%`, unit: "" }
  return figure(options.label, options.keys, rows, axisRow([0, 25, 50, 75, 100], 100, axis))
}

/** A line across the sweeps, broken where a sweep has no value, ending on a dot. */
export function sparkline(values: readonly (number | null)[], title: string): string {
  const known = values.filter((value): value is number => value !== null)
  if (known.length === 0) return "—"
  const width = 96
  const height = 24
  const pad = 3
  const low = Math.min(...known)
  const high = Math.max(...known)
  const x = (index: number) =>
    values.length === 1 ? width / 2 : pad + (index * (width - 2 * pad)) / (values.length - 1)
  const y = (value: number) =>
    high === low ? height / 2 : height - pad - ((value - low) * (height - 2 * pad)) / (high - low)
  const runs: string[][] = [[]]
  values.forEach((value, index) => {
    if (value === null) runs.push([])
    else runs.at(-1)?.push(`${round(x(index))},${round(y(value))}`)
  })
  const lines = runs
    .filter((run) => run.length > 1)
    .map((run) => `<polyline points="${run.join(" ")}"/>`)
    .join("")
  const lastIndex = values.findLastIndex((value) => value !== null)
  const last = values[lastIndex] ?? 0
  const dot = `<circle cx="${round(x(lastIndex))}" cy="${round(y(last))}" r="2.5"/>`
  return `<svg class="bench-spark" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeHtml(title)}"><title>${escapeHtml(title)}</title>${lines}${dot}</svg>`
}

/** Text safe inside an element or a quoted attribute. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"'{}]/g, (character) => `&#${character.charCodeAt(0)};`)
}

/** Round steps from zero to `max` or just past it, at most six of them. */
export function niceTicks(max: number): number[] {
  if (!(max > 0)) return [0, 1]
  const rough = max / 5
  const magnitude = 10 ** Math.floor(Math.log10(rough))
  const step =
    [1, 2, 2.5, 5, 10].map((multiple) => multiple * magnitude).find((size) => size >= rough) ??
    10 * magnitude
  const steps = Math.ceil(max / step - 1e-9)
  return Array.from({ length: steps + 1 }, (_, index) => round(index * step))
}

function figure(
  label: string,
  keys: readonly Key[],
  rows: readonly string[],
  axis: string,
): string {
  const legend =
    keys.length > 1
      ? `<div class="bench-legend">${keys.map((key) => `<span class="bench-key"><i class="bench-swatch bench-s${key.slot}"></i>${escapeHtml(key.label)}</span>`).join("")}</div>`
      : ""
  return `<figure class="bench-figure" v-pre>${legend}<div class="bench-chart" role="img" aria-label="${escapeHtml(label)}">${rows.join("")}${axis}</div></figure>`
}

function chartRow(row: Row, kind: string, track: string, title?: string): string {
  const hover = title === undefined ? "" : ` title="${escapeHtml(title)}"`
  return `<div class="bench-row"${hover}><span class="bench-label">${escapeHtml(row.label)}</span><span class="bench-track ${kind}">${track}</span><span class="bench-value">${escapeHtml(row.value)}</span></div>`
}

// Past this many characters of tick labels, a phone-width figure shows every other label.
const CROWDED_AXIS_CHARACTERS = 16

function axisRow(ticks: readonly number[], top: number, axis: Axis, reference?: Reference): string {
  const texts = ticks.map((tick) => axis.format(tick))
  const labels = ticks
    .map(
      (tick, index) =>
        `<span class="bench-tick" style="left:${percent(tick, top)}">${escapeHtml(texts[index] ?? "")}</span>`,
    )
    .join("")
  const crowded = texts.join("").length > CROWDED_AXIS_CHARACTERS ? " bench-crowded" : ""
  const note =
    reference === undefined
      ? ""
      : `<span class="bench-ref-label" style="left:${percent(reference.value, top)}">${escapeHtml(reference.label)}</span>`
  return `<div class="bench-row bench-axis${crowded}"><span class="bench-label">${escapeHtml(axis.unit)}</span><span class="bench-track">${labels}${note}</span><span class="bench-value"></span></div>`
}

function grid(ticks: readonly number[], top: number): string {
  return ticks
    .slice(1)
    .map((tick) => `<i class="bench-grid" style="left:${percent(tick, top)}"></i>`)
    .join("")
}

function referenceLine(reference: Reference | undefined, top: number): string {
  return reference === undefined
    ? ""
    : `<i class="bench-ref" style="left:${percent(reference.value, top)}"></i>`
}

function percent(value: number, whole: number): string {
  return `${round((100 * value) / whole)}%`
}

function round(value: number): number {
  return Math.round(value * 100) / 100
}
