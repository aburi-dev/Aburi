export type SectionKey =
  | "overview"
  | "api"
  | "exports"
  | "directives"
  | "logic"
  | "types"
  | "internalApi"
  | "slices"
  | "added"
  | "removed"
  | "declinedCalls"
  | "unknown"
  | "notCompared"
  | "partlyRead"
  | "movedChanged"
  | "moved"
  | "components"
  | "otherCode"
  | "dependencies"
  | "dropped"
  | "confidence"
  | "renamedOnly"
  | "tests"
  | "generated"

const SECTIONS: Readonly<Record<SectionKey, { readonly emoji: string; readonly name: string }>> = {
  overview: { emoji: "📋", name: "Overview" },
  api: { emoji: "⚠", name: "API changes" },
  exports: { emoji: "📤", name: "Package exports" },
  directives: { emoji: "🧭", name: "Module directives" },
  logic: { emoji: "🔧", name: "Logic changes" },
  types: { emoji: "🧬", name: "Type changes" },
  internalApi: { emoji: "🔩", name: "Internal API changes" },
  slices: { emoji: "🧵", name: "Slice View" },
  added: { emoji: "➕", name: "Added" },
  removed: { emoji: "➖", name: "Removed" },
  declinedCalls: { emoji: "🕳", name: "Calls left unclassified" },
  unknown: { emoji: "❔", name: "Unknown" },
  notCompared: { emoji: "🚫", name: "Not compared" },
  partlyRead: { emoji: "🧩", name: "Partly read" },
  movedChanged: { emoji: "🔀", name: "Moved + Changed" },
  moved: { emoji: "🔀", name: "Moved" },
  components: { emoji: "🧱", name: "Component changes" },
  otherCode: { emoji: "📝", name: "Other code changes" },
  dependencies: { emoji: "🔗", name: "Dependency changes" },
  dropped: { emoji: "💧", name: "Dropped changes" },
  confidence: { emoji: "🎚", name: "Confidence changes" },
  renamedOnly: { emoji: "🏷", name: "Rename-only changes" },
  tests: { emoji: "🧪", name: "Test files" },
  generated: { emoji: "⚙", name: "Generated files" },
}

/** How a section is named: with its emoji, or in words alone. */
export interface SectionNames {
  /** The section's heading text, which other sections refer to it by. */
  title(section: SectionKey): string
  /** What stands for the section beside a row of another: its emoji, or its name without one. */
  mark(section: SectionKey): string
  /** The section's emoji, or `null` when the report names sections in words alone. */
  glyph(section: SectionKey): string | null
}

export function sectionNames(emoji: boolean): SectionNames {
  const glyph = (section: SectionKey): string | null => (emoji ? SECTIONS[section].emoji : null)
  return {
    title: (section) => {
      const shown = glyph(section)
      return shown === null ? SECTIONS[section].name : `${shown} ${SECTIONS[section].name}`
    },
    mark: (section) => glyph(section) ?? SECTIONS[section].name,
    glyph,
  }
}
