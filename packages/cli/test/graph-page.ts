import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { GRAPH_INDEX_HTML } from "@aburi/graph-view"
import { Window } from "happy-dom"

export interface OpenedPage {
  readonly window: Window
  /** The text of each element `selector` finds, its spaces collapsed. */
  texts(selector: string): string[]
  close(): Promise<void>
}

// A browser reads a page's scripts from the files beside it; this origin serves them from there.
const ORIGIN = "https://graph.invalid/"

/** Opens the page of the view written to `directory`, and waits until every script it loads has run. */
export async function openGraphPage(directory: string): Promise<OpenedPage> {
  const window = new Window({
    url: `${ORIGIN}${GRAPH_INDEX_HTML}`,
    settings: {
      enableJavaScriptEvaluation: true,
      suppressInsecureJavaScriptEnvironmentWarning: true,
      fetch: { virtualServers: [{ url: ORIGIN, directory }] },
    },
  })
  window.document.write(await readFile(join(directory, GRAPH_INDEX_HTML), "utf8"))
  await window.happyDOM.waitUntilComplete()
  return {
    window,
    texts: (selector) =>
      [...window.document.querySelectorAll(selector)].map((element) =>
        (element.textContent ?? "").replace(/\s+/g, " ").trim(),
      ),
    close: () => window.happyDOM.close(),
  }
}
