/** What an element may hold: nodes and text, with nothing for the conditions that did not hold. */
export type Child = Node | string | null | undefined | false

export type Attributes = Readonly<Record<string, string | undefined>>

function append(parent: Node, children: readonly Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue
    // Text through a text node, never as markup: names come from the code scanned.
    parent.appendChild(typeof child === "string" ? document.createTextNode(child) : child)
  }
}

/** An HTML element with `attributes` and `children`. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes: Attributes | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag)
  for (const [name, value] of Object.entries(attributes ?? {})) {
    if (value !== undefined) element.setAttribute(name, value)
  }
  append(element, children)
  return element
}

const SVG_NAMESPACE = "http://www.w3.org/2000/svg"

/** An SVG element with `attributes` and `children`. */
export function s<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attributes: Attributes | null,
  ...children: Child[]
): SVGElementTagNameMap[K] {
  const element = document.createElementNS(SVG_NAMESPACE, tag)
  for (const [name, value] of Object.entries(attributes ?? {})) {
    if (value !== undefined) element.setAttribute(name, value)
  }
  append(element, children)
  return element
}

export function link(href: string, ...children: Child[]): HTMLAnchorElement {
  return h("a", { href }, ...children)
}

export function chip(text: string, title?: string): HTMLSpanElement {
  return h("span", { class: "chip", title }, text)
}

/** A change's status as a coloured badge. */
export function statusBadge(status: string): HTMLSpanElement {
  return h("span", { class: `status status-${status}` }, status)
}

/** The lines of a report entry's `diff` block, coloured by what each adds or removes. */
export function diffBlock(lines: readonly string[]): HTMLPreElement {
  const block = h("pre", { class: "diff" })
  for (const [index, line] of lines.entries()) {
    const kind = line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : undefined
    block.append(h("span", { class: kind }, line), index < lines.length - 1 ? "\n" : "")
  }
  return block
}
