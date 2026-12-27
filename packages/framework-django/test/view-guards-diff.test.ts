import { langPythonPlugin } from "@aburi/lang-python"
import { diffOfEditWith } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { djangoFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("django-guards")

const lineup = { languages: [langPythonPlugin], frameworks: [djangoFrameworkPlugin] }

const viewset = (guards: string) =>
  [
    "from rest_framework import viewsets",
    "from rest_framework.permissions import IsAuthenticated, IsAdminUser",
    "class UserViewSet(viewsets.ReadOnlyModelViewSet):",
    `    permission_classes = [${guards}]`,
    "    def list(self, request):",
    "        return self.users()",
    "",
  ].join("\n")

describe("diff — the guards of a viewset", () => {
  it("are a logic change of the class and of each action it writes", async () => {
    const { diff } = await diffOfEditWith(
      workspace,
      lineup,
      "views.py",
      viewset("IsAuthenticated, IsAdminUser"),
      viewset("IsAuthenticated"),
    )

    const lost = { added: [], removed: ["IsAdminUser"], reordered: false }
    expect(
      diff.symbols.map((change) => [
        "after" in change ? change.after.name : null,
        "delta" in change ? change.delta : null,
      ]),
    ).toEqual([
      ["UserViewSet", expect.objectContaining({ logicChanged: true, middleware: lost })],
      ["UserViewSet.list", expect.objectContaining({ logicChanged: true, middleware: lost })],
    ])
  })
})
