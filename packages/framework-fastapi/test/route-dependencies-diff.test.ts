import { langPythonPlugin } from "@aburi/lang-python"
import { diffOfEditWith } from "@aburi/test-harness"
import { onlyChange, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { fastapiFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("fastapi-dependencies")

const lineup = { languages: [langPythonPlugin], frameworks: [fastapiFrameworkPlugin] }

const removing = (parameters: string) =>
  [
    "from fastapi import APIRouter",
    "from .deps import CurrentUser",
    "router = APIRouter()",
    '@router.delete("/users/{id}")',
    `def remove(${parameters}):`,
    "    return store.remove(id)",
    "",
  ].join("\n")

describe("diff — a path operation's dependencies", () => {
  it("names the one a parameter no longer asks for, an alias of another module's included", async () => {
    await workspace.writeSource(
      "app/deps.py",
      [
        "from typing import Annotated",
        "from fastapi import Depends",
        "def require_user():",
        "    return 1",
        "CurrentUser = Annotated[dict, Depends(require_user)]",
        "",
      ].join("\n"),
    )

    const { diff } = await diffOfEditWith(
      workspace,
      lineup,
      "app/users.py",
      removing("id: int, user: CurrentUser"),
      removing("id: int"),
    )

    expect(onlyChange(diff).delta).toMatchObject({
      logicChanged: true,
      middleware: { added: [], removed: ["require_user"], reordered: false },
    })
  })
})
