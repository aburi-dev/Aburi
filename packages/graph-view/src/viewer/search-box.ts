import { h } from "./dom"
import { fileNote } from "./parts"
import { routeHash } from "./route"
import { qualifiedNameOf, searchSymbols } from "./search"
import type { GraphStore } from "./store"

/**
 * Lists the Symbols the text in `input` names, in `results`; the arrow keys move through them and
 * Enter opens one. The id list loads the first time the box is used.
 */
export function attachSearch(
  store: GraphStore,
  input: HTMLInputElement,
  results: HTMLOListElement,
  open: (hash: string) => void,
): void {
  let selected = -1
  let shown: string[] = []

  const close = () => {
    results.hidden = true
    selected = -1
  }
  const select = (at: number) => {
    selected = at
    for (const [index, item] of [...results.children].entries()) {
      item.setAttribute("aria-selected", String(index === at))
      if (index === at) item.scrollIntoView({ block: "nearest" })
    }
  }
  const render = (items: readonly Node[]) => {
    results.replaceChildren(...items)
    results.hidden = items.length === 0
    selected = -1
  }
  const search = () => {
    const query = input.value
    if (query.trim().length === 0) {
      shown = []
      render([])
      return
    }
    store
      .index()
      .then(({ ids }) => {
        // A later keystroke has searched since.
        if (input.value !== query) return
        shown = searchSymbols(ids, query)
        render(
          shown.length === 0
            ? [h("li", { class: "note" }, "No Symbol matches.")]
            : shown.map((id) => {
                const anchor = h(
                  "a",
                  { href: routeHash({ view: "symbol", id }), title: id },
                  qualifiedNameOf(id),
                  fileNote(id),
                )
                anchor.addEventListener("click", () => {
                  close()
                  input.blur()
                })
                return h("li", { "aria-selected": "false" }, anchor)
              }),
        )
      })
      .catch((error: unknown) => {
        render([
          h("li", { class: "note error" }, error instanceof Error ? error.message : String(error)),
        ])
      })
  }

  input.addEventListener("input", search)
  input.addEventListener("focus", () => {
    if (results.children.length > 0) results.hidden = false
  })
  input.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" && shown.length > 0) {
      event.preventDefault()
      select(Math.min(selected + 1, shown.length - 1))
    } else if (event.key === "ArrowUp" && shown.length > 0) {
      event.preventDefault()
      select(Math.max(selected - 1, 0))
    } else if (event.key === "Enter") {
      const id = shown[selected === -1 ? 0 : selected]
      if (id === undefined) return
      event.preventDefault()
      close()
      input.blur()
      open(routeHash({ view: "symbol", id }))
    } else if (event.key === "Escape") {
      close()
      input.blur()
    }
  })
  input.ownerDocument.addEventListener("pointerdown", (event) => {
    if (event.target instanceof Node && !input.parentElement?.contains(event.target)) close()
  })
  input.ownerDocument.addEventListener("keydown", (event) => {
    // `/` finds a Symbol from anywhere but a field being typed in.
    const typing =
      event.target instanceof HTMLElement &&
      event.target.closest("input, textarea, select") !== null
    if (event.key === "/" && !typing && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault()
      input.focus()
      input.select()
    }
  })
}
