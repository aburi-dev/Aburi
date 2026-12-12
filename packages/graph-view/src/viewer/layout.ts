/** A node to place: its width, and its height. */
export interface LayoutNode {
  readonly width: number
  readonly height: number
}

/** An edge from the node at index `from` to the one at `to`, drawn downwards where it can be. */
export interface LayoutEdge {
  readonly from: number
  readonly to: number
}

export interface PlacedNode {
  /** The left edge. */
  readonly x: number
  /** The top edge. */
  readonly y: number
  readonly layer: number
}

export interface PlacedEdge {
  readonly from: number
  readonly to: number
  /** From the edge of `from` to the edge of `to`, through every layer between. */
  readonly points: readonly (readonly [x: number, y: number])[]
}

export interface Layout {
  readonly width: number
  readonly height: number
  readonly nodes: readonly PlacedNode[]
  readonly edges: readonly PlacedEdge[]
}

export const LAYER_GAP = 64
export const NODE_GAP = 24
export const MARGIN = 16
/** The width a bend of a long edge takes in its layer's order. */
const BEND_WIDTH = 12
const SWEEPS = 12

interface Slot {
  /** A node's index, or -1 for an edge's bend. */
  readonly node: number
  readonly width: number
  readonly up: number[]
  readonly down: number[]
}

/**
 * A layered drawing: every edge points down a layer or more, but the edges that would close a
 * cycle, which point up. A node sits one layer below the lowest node with an edge to it; an edge
 * that spans several layers bends once in each, so the ordering that keeps edges from crossing
 * counts it in every layer it passes.
 */
export function layoutLayers(nodes: readonly LayoutNode[], edges: readonly LayoutEdge[]): Layout {
  const kept = edges.filter(
    ({ from, to }) => from !== to && from < nodes.length && to < nodes.length,
  )
  const reversed = backEdges(nodes.length, kept)
  const downward = kept.map((edge, index) =>
    reversed.has(index) ? { from: edge.to, to: edge.from } : edge,
  )
  const layerOf = longestPathLayers(nodes.length, downward)

  // Slots: the nodes, then a bend for each layer an edge passes without stopping.
  const slots: Slot[] = nodes.map((node, index) => ({
    node: index,
    width: node.width,
    up: [],
    down: [],
  }))
  const slotLayer: number[] = [...layerOf]
  const routes: number[][] = downward.map(({ from, to }) => {
    const route = [from]
    let previous = from
    for (let layer = (layerOf[from] ?? 0) + 1; layer < (layerOf[to] ?? 0); layer++) {
      const bend = slots.length
      slots.push({ node: -1, width: BEND_WIDTH, up: [previous], down: [] })
      slotLayer.push(layer)
      slots[previous]?.down.push(bend)
      route.push(bend)
      previous = bend
    }
    slots[previous]?.down.push(to)
    slots[to]?.up.push(previous)
    route.push(to)
    return route
  })

  const layerCount = Math.max(0, ...slotLayer.map((layer) => layer + 1))
  let order: number[][] = Array.from({ length: layerCount }, () => [])
  for (const [slot, layer] of slotLayer.entries()) order[layer]?.push(slot)
  order = orderLayers(order, slots)

  // Each layer centred under the widest, its rows as tall as its tallest node.
  const rowWidth = order.map((row) =>
    row.reduce((sum, slot, at) => sum + (slots[slot]?.width ?? 0) + (at > 0 ? NODE_GAP : 0), 0),
  )
  const widest = Math.max(0, ...rowWidth)
  const rowHeight = order.map((row) =>
    Math.max(BEND_WIDTH, ...row.map((slot) => nodes[slots[slot]?.node ?? -1]?.height ?? 0)),
  )
  const xs: number[] = new Array<number>(slots.length).fill(0)
  const tops: number[] = []
  let top = MARGIN
  for (const [layer, row] of order.entries()) {
    tops.push(top)
    let x = MARGIN + (widest - (rowWidth[layer] ?? 0)) / 2
    for (const slot of row) {
      xs[slot] = x
      x += (slots[slot]?.width ?? 0) + NODE_GAP
    }
    top += (rowHeight[layer] ?? 0) + LAYER_GAP
  }
  const centre = (slot: number) => (xs[slot] ?? 0) + (slots[slot]?.width ?? 0) / 2
  const topOf = (slot: number) => tops[slotLayer[slot] ?? 0] ?? 0
  const bottomOf = (slot: number) => {
    const node = slots[slot]?.node ?? -1
    return topOf(slot) + (node === -1 ? BEND_WIDTH : (nodes[node]?.height ?? 0))
  }

  const placedEdges: PlacedEdge[] = kept.map((edge, index) => {
    const route = routes[index] ?? []
    const points = route.map((slot, at): readonly [number, number] => {
      if (at === 0) return [centre(slot), bottomOf(slot)]
      if (at === route.length - 1) return [centre(slot), topOf(slot)]
      return [centre(slot), (topOf(slot) + bottomOf(slot)) / 2]
    })
    return { from: edge.from, to: edge.to, points: reversed.has(index) ? points.reverse() : points }
  })
  return {
    width: widest + 2 * MARGIN,
    height: layerCount === 0 ? 2 * MARGIN : top - LAYER_GAP + MARGIN,
    nodes: nodes.map((_, index) => ({
      x: xs[index] ?? 0,
      y: topOf(index),
      layer: layerOf[index] ?? 0,
    })),
    edges: placedEdges,
  }
}

/** The edges a depth-first walk from each node, in index order, finds pointing back up its path. */
function backEdges(count: number, edges: readonly LayoutEdge[]): Set<number> {
  const outgoing: number[][] = Array.from({ length: count }, () => [])
  for (const [index, { from }] of edges.entries()) outgoing[from]?.push(index)
  const state = new Array<0 | 1 | 2>(count).fill(0)
  const back = new Set<number>()
  for (let root = 0; root < count; root++) {
    if (state[root] !== 0) continue
    // An explicit stack, so a long chain of Components cannot overflow the call stack.
    const stack: { node: number; next: number }[] = [{ node: root, next: 0 }]
    state[root] = 1
    while (stack.length > 0) {
      const frame = stack[stack.length - 1]
      if (frame === undefined) break
      const edge = outgoing[frame.node]?.[frame.next]
      if (edge === undefined) {
        state[frame.node] = 2
        stack.pop()
        continue
      }
      frame.next++
      const to = edges[edge]?.to ?? 0
      if (state[to] === 1) back.add(edge)
      else if (state[to] === 0) {
        state[to] = 1
        stack.push({ node: to, next: 0 })
      }
    }
  }
  return back
}

function longestPathLayers(count: number, edges: readonly LayoutEdge[]): number[] {
  const incoming = new Array<number>(count).fill(0)
  const outgoing: number[][] = Array.from({ length: count }, () => [])
  for (const { from, to } of edges) {
    incoming[to] = (incoming[to] ?? 0) + 1
    outgoing[from]?.push(to)
  }
  const layer = new Array<number>(count).fill(0)
  const ready = [...incoming.keys()].filter((node) => incoming[node] === 0)
  while (ready.length > 0) {
    const node = ready.shift() ?? 0
    for (const to of outgoing[node] ?? []) {
      layer[to] = Math.max(layer[to] ?? 0, (layer[node] ?? 0) + 1)
      incoming[to] = (incoming[to] ?? 0) - 1
      if (incoming[to] === 0) ready.push(to)
    }
  }
  return layer
}

/**
 * Orders each layer by the mean position of each slot's neighbours in the layer above, then below,
 * sweeping down and up, and keeps the order with the fewest crossings.
 */
function orderLayers(initial: number[][], slots: readonly Slot[]): number[][] {
  const order = initial.map((row) => [...row])
  let best = order.map((row) => [...row])
  let fewest = crossings(order, slots)
  for (let sweep = 0; sweep < SWEEPS && fewest > 0; sweep++) {
    const downwards = sweep % 2 === 0
    const layers = [...order.keys()]
    for (const layer of downwards ? layers.slice(1) : layers.slice(0, -1).reverse()) {
      const neighbourRow = order[downwards ? layer - 1 : layer + 1] ?? []
      const position = new Map(neighbourRow.map((slot, at) => [slot, at]))
      const row = order[layer] ?? []
      const current = new Map(row.map((slot, at) => [slot, at]))
      const weight = (slot: number): number => {
        const neighbours = (downwards ? slots[slot]?.up : slots[slot]?.down) ?? []
        const at = neighbours.flatMap((neighbour) => position.get(neighbour) ?? [])
        if (at.length === 0) return current.get(slot) ?? 0
        return at.reduce((sum, value) => sum + value, 0) / at.length
      }
      const weights = new Map(row.map((slot) => [slot, weight(slot)]))
      order[layer] = [...row].sort(
        (a, b) =>
          (weights.get(a) ?? 0) - (weights.get(b) ?? 0) ||
          (current.get(a) ?? 0) - (current.get(b) ?? 0),
      )
    }
    const count = crossings(order, slots)
    if (count < fewest) {
      fewest = count
      best = order.map((row) => [...row])
    }
  }
  return best
}

/** How many pairs of edges between adjacent layers cross. */
function crossings(order: readonly (readonly number[])[], slots: readonly Slot[]): number {
  let total = 0
  for (let layer = 0; layer + 1 < order.length; layer++) {
    const below = new Map((order[layer + 1] ?? []).map((slot, at) => [slot, at]))
    const pairs: [number, number][] = []
    for (const [at, slot] of (order[layer] ?? []).entries()) {
      for (const down of slots[slot]?.down ?? []) {
        const to = below.get(down)
        if (to !== undefined) pairs.push([at, to])
      }
    }
    for (let i = 0; i < pairs.length; i++) {
      for (let j = i + 1; j < pairs.length; j++) {
        const [a, b] = pairs[i] ?? [0, 0]
        const [c, d] = pairs[j] ?? [0, 0]
        if ((a - c) * (b - d) < 0) total++
      }
    }
  }
  return total
}
