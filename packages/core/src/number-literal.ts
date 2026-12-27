/**
 * A number with the letter case a formatter may rewrite settled, and for a decimal its exponent
 * and its leading and trailing zeros too: `0XFF` reads as `0xff`, `1.50` as `1.5`, `.5E+01` as
 * `0.5e1` and `1e0` as `1`.
 */
export function canonicalNumber(text: string): string {
  if (/^[\d_]+n?$/.test(text)) return text
  const lower = text.toLowerCase()
  if (/^0[box]/.test(lower) || lower.endsWith("n")) return lower
  return lower
    .replace(/^([\d.]+e)(?:\+|(-))?0*(\d)/, "$1$2$3")
    .replace(/^([\d.]+)e[+-]?0+$/, "$1")
    .replace(/^\./, "0.")
    .replace(/(\.\d*?)0+(?=e|$)/, "$1")
    .replace(/\.(?=e|$)/, "")
}
