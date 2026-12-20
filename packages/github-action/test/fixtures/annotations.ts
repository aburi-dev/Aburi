import type { DiffAnnotation } from "@aburi/types"

/** Where an annotation sits in the commit the check or review is read at. */
export interface Placement {
  readonly path: string
  readonly startLine: number
  readonly endLine: number
}

export type PlacedAnnotation = DiffAnnotation & {
  /** `null` when that commit holds the Symbol nowhere the report read it. */
  readonly placed: Placement | null
}

/** One entry of `annotations.json`: an API change to `charge` in `src/pay.ts`, lines 3 to 5. */
export function annotation(overrides: Partial<DiffAnnotation> = {}): DiffAnnotation {
  return {
    section: "api",
    heading: "API changes",
    side: "head",
    symbol: "src/pay.ts#charge",
    title: "charge (function)",
    summary: "signature changed",
    file: "src/pay.ts",
    startLine: 3,
    endLine: 5,
    details: [],
    lines: [],
    ...overrides,
  }
}

/** `entry` placed at its own lines, as `place-annotations.mjs` writes it when the file matches. */
export function placedAtItsLines(entry: DiffAnnotation): PlacedAnnotation {
  return {
    ...entry,
    placed: { path: entry.file, startLine: entry.startLine, endLine: entry.endLine },
  }
}

export function unplaced(entry: DiffAnnotation): PlacedAnnotation {
  return { ...entry, placed: null }
}
