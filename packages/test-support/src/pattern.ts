/** `text` with every character a RegExp reads as syntax escaped, so a pattern matches it as written. */
export function escapedForPattern(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}
