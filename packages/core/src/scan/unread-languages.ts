import type { Component, ComponentId, LanguageId } from "@aburi/types"
import { isFrequentLanguage, type LanguageFileCount } from "../component-languages"
import { compareBy } from "../order"
import { buildComponentAttribution } from "./attribute"
import type { UnclaimedFile } from "./discover"

export interface UnreadLanguage extends LanguageFileCount {
  /** `null` for the files no Component holds. */
  component: ComponentId | null
}

/**
 * Held to the census's threshold, over the files discovery found in the Component, or in none, so
 * that a handful of files warns of nothing whatever its language, the `ts` a Component falls back
 * to included. Counted at every depth, which the census does not read to, so files too deep for it
 * still warn.
 */
export function unreadLanguages(
  components: readonly Component[],
  read: readonly { readonly path: string }[],
  unread: readonly UnclaimedFile[],
): UnreadLanguage[] {
  const attribute = buildComponentAttribution(components)
  const totals = new Map<ComponentId | null, number>()
  const tally = (path: string): ComponentId | null => {
    const owner = attribute(path)
    totals.set(owner, (totals.get(owner) ?? 0) + 1)
    return owner
  }
  for (const file of read) tally(file.path)
  const counts = new Map<ComponentId | null, Map<LanguageId, number>>()
  for (const file of unread) {
    const owner = tally(file.path)
    let perLanguage = counts.get(owner)
    if (perLanguage === undefined) {
      perLanguage = new Map()
      counts.set(owner, perLanguage)
    }
    perLanguage.set(file.language, (perLanguage.get(file.language) ?? 0) + 1)
  }
  return [...components.map((component) => component.id), null].flatMap((component) => {
    const total = totals.get(component) ?? 0
    return [...(counts.get(component) ?? [])]
      .filter(([, files]) => isFrequentLanguage(files, total))
      .map(([language, files]) => ({ component, language, files }))
      .sort(compareBy((entry) => entry.language))
  })
}
