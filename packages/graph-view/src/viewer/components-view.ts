import type { GraphComponent, GraphWorkspace } from "../model"
import { chip, h, link, s } from "./dom"
import { type Layout, layoutLayers, MARGIN, NODE_GAP } from "./layout"
import { componentLink, count, effectCounts } from "./parts"
import { impliedEdges } from "./reduce"
import { routeHash } from "./route"

const NODE_HEIGHT = 44
/** A node's height with a third line, for the effects its Component's Symbols perform. */
const NODE_HEIGHT_WITH_EFFECTS = 60
const NODE_EFFECTS = 3
const NODE_PADDING = 12
const NAME_FONT = '600 13px system-ui, -apple-system, "Segoe UI", sans-serif'
const NOTE_FONT = '11px system-ui, -apple-system, "Segoe UI", sans-serif'
/** The width the Components no dependency joins wrap at, when the graph above is narrower. */
const GRID_WIDTH = 960
/** Past this many Components, the table alone: a layered drawing of thousands is unreadable. */
export const COMPONENT_GRAPH_LIMIT = 400

let measuring: CanvasRenderingContext2D | null | undefined

function textWidth(text: string, font: string, size: number): number {
  measuring ??= document.createElement("canvas").getContext("2d")
  if (measuring === null) return text.length * size * 0.6
  measuring.font = font
  return measuring.measureText(text).width
}

/** The effects a Component's Symbols perform most often, as a node's third line. */
function effectsLineOf(component: GraphComponent): string {
  const shown = component.effects.slice(0, NODE_EFFECTS).map(([id]) => id)
  const rest = component.effects.length - shown.length
  return `${shown.join(" · ")}${rest > 0 ? ` +${rest}` : ""}`
}

function noteOf(component: GraphComponent): string {
  const symbols = count(component.symbols, "Symbol")
  return component.changed > 0 ? `${symbols} · ${component.changed} changed` : symbols
}

export function componentsView(workspace: GraphWorkspace): HTMLElement {
  const total = workspace.components.reduce(
    (sum, { symbols }) => sum + symbols,
    workspace.unassigned?.symbols ?? 0,
  )
  const section = h(
    "section",
    null,
    h("h1", null, "Components"),
    h(
      "p",
      { class: "meta" },
      `${count(workspace.components.length, "Component")} · ${count(total, "Symbol")} in ${count(workspace.files.length, "file")}`,
      workspace.languages.length > 0 ? ` · ${workspace.languages.join(", ")}` : "",
      workspace.skippedFiles > 0
        ? ` · ${count(workspace.skippedFiles, "file")} the scan gave up on, workspace.md names ${workspace.skippedFiles === 1 ? "it" : "them"}`
        : "",
    ),
  )
  if (workspace.components.length === 0) {
    section.append(h("p", { class: "note" }, "The scan found no Component."))
  } else if (workspace.components.length > COMPONENT_GRAPH_LIMIT) {
    section.append(
      h(
        "p",
        { class: "note" },
        `${count(workspace.components.length, "Component")} are too many to draw; the table lists them.`,
      ),
    )
  } else {
    section.append(componentGraph(workspace))
  }
  if (workspace.components.length > 0 || workspace.unassigned !== null)
    section.append(componentTable(workspace))
  return section
}

/**
 * The Components joined by a dependency in layers, each above the ones it depends on, and the rest in
 * rows beneath them.
 */
function componentGraph(workspace: GraphWorkspace): HTMLElement {
  const { components } = workspace
  const implied = impliedEdges(components.length, workspace.edges)
  const edges = workspace.edges.filter((_, at) => !implied.has(at))
  const widths = components.map((component) =>
    Math.ceil(
      Math.max(
        textWidth(component.name, NAME_FONT, 13),
        textWidth(noteOf(component), NOTE_FONT, 11),
        textWidth(effectsLineOf(component), NOTE_FONT, 11),
      ) +
        2 * NODE_PADDING,
    ),
  )
  const nodeHeight = components.some(({ effects }) => effects.length > 0)
    ? NODE_HEIGHT_WITH_EFFECTS
    : NODE_HEIGHT
  const joined = [...new Set(edges.flatMap(({ from, to }) => [from, to]))].sort((a, b) => a - b)
  const local = new Map(joined.map((component, at) => [component, at]))
  const layout: Layout = layoutLayers(
    joined.map((component) => ({ width: widths[component] ?? 0, height: nodeHeight })),
    edges.flatMap(({ from, to }) => {
      const a = local.get(from)
      const b = local.get(to)
      return a === undefined || b === undefined ? [] : [{ from: a, to: b }]
    }),
  )
  const position = new Map<number, { x: number; y: number }>()
  for (const [at, component] of joined.entries()) {
    const placed = layout.nodes[at]
    if (placed !== undefined) position.set(component, placed)
  }

  // The rest in rows as wide as the drawing above, or as `GRID_WIDTH` when it is narrower.
  const alone = components.flatMap((_, index) => (local.has(index) ? [] : [index]))
  const rowLimit = Math.max(layout.width, GRID_WIDTH) - MARGIN
  let x = MARGIN
  let y = joined.length > 0 ? layout.height : MARGIN
  for (const component of alone) {
    const width = widths[component] ?? 0
    if (x > MARGIN && x + width > rowLimit) {
      x = MARGIN
      y += nodeHeight + NODE_GAP
    }
    position.set(component, { x, y })
    x += width + NODE_GAP
  }
  const width = Math.max(
    layout.width,
    alone.length > 0 ? Math.min(rowLimit + MARGIN, x - NODE_GAP + MARGIN) : 0,
  )
  const height = alone.length > 0 ? y + nodeHeight + MARGIN : layout.height

  const svg = s(
    "svg",
    {
      viewBox: `0 0 ${width} ${height}`,
      width: String(width),
      height: String(height),
      role: "img",
      "aria-label": "Component graph",
    },
    s(
      "defs",
      null,
      s(
        "marker",
        {
          id: "arrow",
          viewBox: "0 0 10 10",
          refX: "10",
          refY: "5",
          markerWidth: "8",
          markerHeight: "8",
          orient: "auto-start-reverse",
        },
        s("path", { d: "M0,0 L10,5 L0,10 z", class: "arrow" }),
      ),
    ),
  )
  for (const [at, edge] of edges.entries()) {
    const points = layout.edges[at]?.points ?? []
    const from = components[edge.from]?.name ?? ""
    const to = components[edge.to]?.name ?? ""
    const carried = edge.effects.length > 0 ? `; ${edge.effects.join(", ")}` : ""
    svg.append(
      s(
        "path",
        {
          class: "edge",
          d: pathThrough(points),
          "marker-end": "url(#arrow)",
          "data-from": String(edge.from),
          "data-to": String(edge.to),
        },
        s("title", null, `${from} → ${to}: ${edge.via.join(", ")}${carried}`),
      ),
    )
  }
  for (const [index, component] of components.entries()) {
    const at = position.get(index)
    if (at === undefined) continue
    const nodeWidth = widths[index] ?? 0
    const node = s(
      "a",
      {
        href: routeHash({ view: "component", id: component.id }),
        class: component.changed > 0 ? "node changed" : "node",
        "data-index": String(index),
      },
      s("title", null, `${component.name}\n${component.roots.join("\n")}`),
      s("rect", {
        x: String(at.x),
        y: String(at.y),
        width: String(nodeWidth),
        height: String(nodeHeight),
        rx: "6",
      }),
      s(
        "text",
        { x: String(at.x + NODE_PADDING), y: String(at.y + 19), class: "name" },
        component.name,
      ),
      s(
        "text",
        { x: String(at.x + NODE_PADDING), y: String(at.y + 35), class: "sub" },
        noteOf(component),
      ),
      component.effects.length > 0
        ? s(
            "text",
            { x: String(at.x + NODE_PADDING), y: String(at.y + 51), class: "effects" },
            effectsLineOf(component),
          )
        : null,
    )
    svg.append(node)
  }
  // A Component's own edges stand out while the pointer is on it.
  svg.addEventListener("pointerover", (event) => lightEdges(svg, event.target))
  svg.addEventListener("focusin", (event) => lightEdges(svg, event.target))
  svg.addEventListener("pointerleave", () => lightEdges(svg, null))

  const frame = h("div", { class: "graph" }, svg)
  // The widest layers overflow the frame: it opens on their middle, where the drawing is centred.
  requestAnimationFrame(() => {
    frame.scrollLeft = (frame.scrollWidth - frame.clientWidth) / 2
  })
  const fit = h(
    "button",
    { type: "button", class: "more", "aria-pressed": "false" },
    "Fit to width",
  )
  fit.addEventListener("click", () => {
    fit.setAttribute("aria-pressed", String(frame.classList.toggle("fit")))
  })
  return h(
    "div",
    null,
    h(
      "p",
      { class: "meta" },
      "Each Component sits above the Components it depends on.",
      implied.size > 0
        ? ` ${count(implied.size, "dependency", "dependencies")} another path already implies ${implied.size === 1 ? "is" : "are"} not drawn; the table lists every one.`
        : "",
      " ",
      width > GRID_WIDTH ? fit : null,
    ),
    frame,
  )
}

function lightEdges(svg: SVGSVGElement, target: EventTarget | null): void {
  const node = target instanceof Element ? target.closest(".node") : null
  const index = node?.getAttribute("data-index") ?? null
  for (const edge of svg.querySelectorAll(".edge")) {
    const lit =
      index !== null &&
      (edge.getAttribute("data-from") === index || edge.getAttribute("data-to") === index)
    edge.classList.toggle("lit", lit)
  }
}

/** A curve through `points`, leaving and entering each vertically. */
function pathThrough(points: readonly (readonly [number, number])[]): string {
  const [first, ...rest] = points
  if (first === undefined) return ""
  let path = `M${first[0]},${first[1]}`
  let [px, py] = first
  for (const [x, y] of rest) {
    const bend = (y - py) / 2
    path += ` C${px},${py + bend} ${x},${y - bend} ${x},${y}`
    px = x
    py = y
  }
  return path
}

function componentTable(workspace: GraphWorkspace): HTMLElement {
  const compared = workspace.changes !== null
  const dependsOn = (index: number) =>
    workspace.edges
      .filter(({ from }) => from === index)
      .map(({ to }) => componentLink(workspace, to))
  const body = h("tbody", null)
  for (const [index, component] of workspace.components.entries()) {
    body.append(
      h(
        "tr",
        null,
        h("td", null, componentLink(workspace, index)),
        h("td", { class: "mono" }, component.roots.join(", ")),
        h(
          "td",
          null,
          h(
            "span",
            { class: "chips" },
            ...[...component.languages, ...component.frameworks].map((name) => chip(name)),
          ),
        ),
        h("td", { class: "number" }, component.symbols.toLocaleString("en")),
        compared
          ? h(
              "td",
              { class: "number" },
              component.changed > 0 ? component.changed.toLocaleString("en") : "",
            )
          : null,
        h("td", null, effectCounts(component, 4)),
        h("td", null, h("span", { class: "chips" }, ...dependsOn(index))),
      ),
    )
  }
  const unassigned = workspace.unassigned
  if (unassigned !== null) {
    body.append(
      h(
        "tr",
        null,
        h("td", null, link(routeHash({ view: "unassigned" }), "Symbols no Component holds")),
        h("td", null),
        h("td", null),
        h("td", { class: "number" }, unassigned.symbols.toLocaleString("en")),
        compared
          ? h(
              "td",
              { class: "number" },
              unassigned.changed > 0 ? unassigned.changed.toLocaleString("en") : "",
            )
          : null,
        h("td", null, effectCounts(unassigned, 4)),
        h("td", null),
      ),
    )
  }
  return h(
    "table",
    null,
    h(
      "thead",
      null,
      h(
        "tr",
        null,
        h("th", null, "Component"),
        h("th", null, "Roots"),
        h("th", null, "Stack"),
        h("th", { class: "number" }, "Symbols"),
        compared ? h("th", { class: "number" }, "Changed") : null,
        h("th", null, "Effects"),
        h("th", null, "Depends on"),
      ),
    ),
    body,
  )
}
