import { commonMark } from "./rendered"

export function bytes(markdown: string): number {
  return Buffer.byteLength(markdown, "utf8")
}

export function noteOf(markdown: string): string {
  return markdown.split("\n").find((line) => line.startsWith("> ⚠")) ?? ""
}

const ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"' }

/** markdown-it strikes through on `~~` only, where GitHub also takes a single `~`. */
export function shownText(markdown: string): string {
  return commonMark
    .render(markdown)
    .replace(/<[^>]*>/g, "")
    .replace(/&(amp|lt|gt|quot);/g, (_, name: string) => ENTITIES[name] ?? "")
}

/** The report as the size cap first cuts it: without the overview, which any cap leaves out. */
export function withoutOverview(markdown: string): string {
  const lines = markdown.split("\n")
  const start = lines.indexOf("## 📋 Overview")
  if (start === -1) return markdown
  const end = lines.findIndex((line, i) => i > start && line.startsWith("## "))
  return [...lines.slice(0, start), ...lines.slice(end)].join("\n")
}

/** The lines of the first `diff` block of a report, or of the entry headed `heading`. */
export function diffBlockOf(markdown: string, heading?: string): string[] {
  const entry = heading === undefined ? 0 : markdown.indexOf(`\n${heading}`)
  if (entry === -1) throw new Error(`no ${heading} in:\n${markdown}`)
  const start = markdown.indexOf("```diff\n", entry)
  if (start === -1) throw new Error(`no diff block in:\n${markdown}`)
  const body = markdown.slice(start + "```diff\n".length)
  return body.slice(0, body.indexOf("\n```")).split("\n")
}
