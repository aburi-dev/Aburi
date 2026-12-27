import { isHandlerShaped, type SyntaxNode, unwrapValue, writtenChildren } from "@aburi/core"

const ONE_BY_ONE = { flattensArrays: false }

/** Whether an argument may be a handler, for a framework that takes each as an argument of its own. */
export function mayHoldHandler(argument: SyntaxNode): boolean {
  const value = unwrapValue(argument)
  if (value.type !== "spread_element") return isHandlerShaped(value, ONE_BY_ONE)
  // A spread hands over each value it holds, any of which may be a handler.
  const [held] = writtenChildren(value)
  return held !== undefined && isHandlerShaped(held, ONE_BY_ONE)
}

/**
 * The handlers that run ahead of the one that answers, which is the last. A spread there may hold
 * others as well as that one, and what it holds is not seen.
 */
export function aheadOfLast(handlers: readonly SyntaxNode[]): readonly SyntaxNode[] {
  const last = handlers.at(-1)
  const isSpread = last !== undefined && unwrapValue(last).type === "spread_element"
  return isSpread ? handlers : handlers.slice(0, -1)
}
