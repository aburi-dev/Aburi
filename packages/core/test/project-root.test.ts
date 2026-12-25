import { componentId, relativePath } from "@aburi/test-support"
import type { FileComponent, FilePackage } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { projectRoot } from "../src"

function component(root: string): FileComponent {
  return { id: componentId("web"), root: relativePath(root), frameworks: [] }
}

function nearestPackage(root: string): FilePackage {
  return { root: relativePath(root), frameworks: [] }
}

function formatOnly(root: string, frameworks: string[], from: string): FilePackage {
  return { root: relativePath(root), frameworks, frameworksFrom: relativePath(from) }
}

describe("projectRoot", () => {
  it.each<[string, FileComponent | null, FilePackage | null, string]>([
    ["neither", null, null, "."],
    ["a Component alone", component("apps/web"), null, "apps/web"],
    ["a package alone", null, nearestPackage("apps/web"), "apps/web"],
    [
      "a package at the Component's root",
      component("apps/web"),
      nearestPackage("apps/web"),
      "apps/web",
    ],
    [
      "a package below the Component's root",
      component("apps"),
      nearestPackage("apps/web"),
      "apps/web",
    ],
    [
      "a package under a workspace-wide Component",
      component("."),
      nearestPackage("apps/web"),
      "apps/web",
    ],
    ["a root package above the Component", component("apps/web"), nearestPackage("."), "apps/web"],
    [
      "a package above the Component",
      component("apps/web/site"),
      nearestPackage("apps"),
      "apps/web/site",
    ],
    ["a Component inside a convention directory", component("app"), nearestPackage("."), "."],
    ["a Component deep inside one", component("web/app/routes"), nearestPackage("web"), "web"],
    [
      "a package that only sets the module format, below the Component",
      component("apps/web"),
      formatOnly("apps/web/server", ["nextjs"], "apps/web"),
      "apps/web",
    ],
    [
      "the same where no Component holds the file",
      null,
      formatOnly("server", ["nextjs"], "."),
      ".",
    ],
    ["a package under none that records a framework", null, formatOnly("lib", [], "."), "lib"],
    ["a directory merely named like one", component("apps/app"), nearestPackage("."), "apps/app"],
  ])("reads the project of %s", (_, held, under, expected) => {
    expect(projectRoot(held, under, ["app", "src"])).toBe(expected)
  })
})
