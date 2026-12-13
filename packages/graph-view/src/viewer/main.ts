import { GRAPH_GLOBAL } from "../model"
import { createViewer } from "./app"
import type { LoadScript } from "./store"

const loadScript: LoadScript = (path, settled) => {
  const script = document.createElement("script")
  script.src = path
  const done = () => {
    script.remove()
    settled()
  }
  script.addEventListener("load", done)
  script.addEventListener("error", done)
  document.head.append(script)
}

const viewer = createViewer(document, loadScript)
// The data files call it by name; defined once, so a later script cannot replace it.
Object.defineProperty(window, GRAPH_GLOBAL, { value: viewer.receive })
viewer.open()
