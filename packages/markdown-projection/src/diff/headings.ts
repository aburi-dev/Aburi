export type SectionKey =
  | "overview"
  | "api"
  | "logic"
  | "types"
  | "slices"
  | "added"
  | "removed"
  | "unknown"
  | "notCompared"
  | "movedChanged"
  | "moved"
  | "components"
  | "dependencies"
  | "dropped"
  | "confidence"
  | "renamedOnly"
  | "syntaxOnly"
  | "tests"
  | "generated"

const SECTIONS: Readonly<Record<SectionKey, { readonly emoji: string; readonly name: string }>> = {
  overview: { emoji: "📋", name: "Overview" },
  api: { emoji: "⚠", name: "API changes" },
  logic: { emoji: "🔧", name: "Logic changes" },
  types: { emoji: "🧬", name: "Type changes" },
  slices: { emoji: "🧵", name: "Slice View" },
  added: { emoji: "➕", name: "Added" },
  removed: { emoji: "➖", name: "Removed" },
  unknown: { emoji: "❔", name: "Unknown" },
  notCompared: { emoji: "🚫", name: "Not compared" },
  movedChanged: { emoji: "🔀", name: "Moved + Changed" },
  moved: { emoji: "🔀", name: "Moved" },
  components: { emoji: "🧱", name: "Component changes" },
  dependencies: { emoji: "🔗", name: "Dependency changes" },
  dropped: { emoji: "💧", name: "Dropped changes" },
  confidence: { emoji: "🎚", name: "Confidence changes" },
  renamedOnly: { emoji: "🏷", name: "Rename-only changes" },
  syntaxOnly: { emoji: "🎨", name: "Syntax-only changes" },
  tests: { emoji: "🧪", name: "Test files" },
  generated: { emoji: "⚙", name: "Generated files" },
}

/** How a section is named: with its emoji, or in words alone. */
export interface SectionNames {
  /** The section's `##` heading. */
  heading(section: SectionKey): string
  /** The heading's text, which other sections refer to it by. */
  title(section: SectionKey): string
  /** What stands for the section beside a row of another: its emoji, or its name without one. */
  mark(section: SectionKey): string
  readonly emoji: boolean
}

export function sectionNames(emoji: boolean): SectionNames {
  const title = (section: SectionKey): string => {
    const { emoji: glyph, name } = SECTIONS[section]
    return emoji ? `${glyph} ${name}` : name
  }
  return {
    heading: (section) => `## ${title(section)}`,
    title,
    mark: (section) => (emoji ? SECTIONS[section].emoji : SECTIONS[section].name),
    emoji,
  }
}
