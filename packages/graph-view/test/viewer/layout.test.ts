import { describe, expect, it } from "vitest"
import { LAYER_GAP, type Layout, layoutLayers, MARGIN, NODE_GAP } from "../../src/viewer/layout"

const box = { width: 100, height: 40 }
const boxes = (count: number) => Array.from({ length: count }, () => box)

function centreX(layout: Layout, node: number): number {
  return (layout.nodes[node]?.x ?? 0) + box.width / 2
}

describe("layoutLayers", () => {
  it("places each node a layer below every node with an edge to it", () => {
    const edges = [
      { from: 0, to: 1 },
      { from: 0, to: 2 },
      { from: 1, to: 3 },
      { from: 2, to: 3 },
    ]
    const layout = layoutLayers(boxes(4), edges)

    expect(layout.nodes.map(({ layer }) => layer)).toEqual([0, 1, 1, 2])
    for (const { from, to } of edges) {
      expect(layout.nodes[to]?.y).toBe((layout.nodes[from]?.y ?? 0) + box.height + LAYER_GAP)
    }
  })

  it("draws each edge from the bottom of its source to the top of its target", () => {
    const layout = layoutLayers(boxes(2), [{ from: 0, to: 1 }])
    const [edge] = layout.edges

    expect(edge?.points).toEqual([
      [centreX(layout, 0), MARGIN + box.height],
      [centreX(layout, 1), MARGIN + box.height + LAYER_GAP],
    ])
  })

  it("turns the edge that closes a cycle upwards, still from its source to its target", () => {
    const layout = layoutLayers(boxes(3), [
      { from: 0, to: 1 },
      { from: 1, to: 2 },
      { from: 2, to: 0 },
    ])

    expect(layout.nodes.map(({ layer }) => layer)).toEqual([0, 1, 2])
    const closing = layout.edges[2]
    expect(closing?.points[0]).toEqual([centreX(layout, 2), layout.nodes[2]?.y])
    expect(closing?.points.at(-1)).toEqual([
      centreX(layout, 0),
      (layout.nodes[0]?.y ?? 0) + box.height,
    ])
  })

  it("bends an edge once in each layer it passes", () => {
    const layout = layoutLayers(boxes(4), [
      { from: 0, to: 1 },
      { from: 1, to: 2 },
      { from: 2, to: 3 },
      { from: 0, to: 3 },
    ])

    expect(layout.edges[3]?.points).toHaveLength(4)
  })

  it("orders a layer so that edges that need not cross do not", () => {
    // Read in index order, 0 sits over 3 and 1 over 2, and the two edges cross.
    const layout = layoutLayers(boxes(4), [
      { from: 0, to: 3 },
      { from: 1, to: 2 },
    ])
    const leftToRight = (a: number, b: number) => Math.sign(centreX(layout, a) - centreX(layout, b))

    expect(leftToRight(0, 1)).toBe(leftToRight(3, 2))
  })

  it("keeps a layer's nodes a gap apart and inside the drawing", () => {
    const layout = layoutLayers(boxes(3), [
      { from: 0, to: 1 },
      { from: 0, to: 2 },
    ])
    const [left, right] = [layout.nodes[1], layout.nodes[2]].sort(
      (a, b) => (a?.x ?? 0) - (b?.x ?? 0),
    )

    expect((right?.x ?? 0) - (left?.x ?? 0)).toBe(box.width + NODE_GAP)
    for (const node of layout.nodes) {
      expect(node.x).toBeGreaterThanOrEqual(MARGIN)
      expect(node.x + box.width).toBeLessThanOrEqual(layout.width - MARGIN)
      expect(node.y + box.height).toBeLessThanOrEqual(layout.height - MARGIN)
    }
  })

  it("leaves out an edge from a node to itself, or to a node it was not given", () => {
    const layout = layoutLayers(boxes(1), [
      { from: 0, to: 0 },
      { from: 0, to: 5 },
    ])

    expect(layout.edges).toEqual([])
    expect(layout.nodes).toEqual([{ x: MARGIN, y: MARGIN, layer: 0 }])
  })

  it("draws nothing for no nodes", () => {
    expect(layoutLayers([], [])).toEqual({
      width: 2 * MARGIN,
      height: 2 * MARGIN,
      nodes: [],
      edges: [],
    })
  })
})
