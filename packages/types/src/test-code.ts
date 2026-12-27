import type { Symbol as IRSymbol } from "./generated/ir"

/** Whether the Symbol is test code: its file is a test file, or its language says that it is. */
export function isTestCode(symbol: Pick<IRSymbol, "inTestFile" | "testCode">): boolean {
  return symbol.inTestFile === true || symbol.testCode === true
}
