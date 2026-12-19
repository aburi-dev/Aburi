import { ABURI_COMMENT_BODY_MAX_BYTES } from "@aburi/github-action"
import { benchmarksPage } from "./page.ts"
import { readSweeps } from "./sweeps.ts"

export default {
  paths(): { params: { page: string }; content: string }[] {
    return [
      {
        params: { page: "index" },
        content: benchmarksPage(readSweeps(), ABURI_COMMENT_BODY_MAX_BYTES),
      },
    ]
  },
}
