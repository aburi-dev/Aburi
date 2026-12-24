import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { diffOfEdit } from "./fixtures/scan"

const workspace = useScratchWorkspace("who-can-name")

const cache = (found: string, parts: string) => `export class Cache {
  readonly #entries = new Map<string, string>()

  get(key: string): string | ${found} {
    return this.#lookup(key)
  }

  #lookup(key: string): string | ${found} {
    return this.#entries.get(key)!
  }

  private read(key: string): string | ${found} {
    return this.#lookup(key)
  }

  protected find(key: string): string | ${found} {
    return this.#lookup(key)
  }
}

function joinParts(parts: ${parts}, separator: string): string {
  return parts.join(separator)
}

export function keyOf(parts: string[]): string {
  return joinParts(parts, "/")
}
`

describe("diff — an edited signature", () => {
  it("is an API change whoever can name its Symbol, whose visibility says who can", async () => {
    const diff = await diffOfEdit(
      workspace,
      "src/cache.ts",
      cache("null", "string[]"),
      cache("undefined", "readonly string[]"),
    )

    expect(
      diff.symbols.flatMap((change) =>
        change.status === "changed" && change.delta.apiChanged
          ? [[change.after.name, change.after.visibility]]
          : [],
      ),
    ).toEqual([
      ["Cache.#lookup", "private"],
      ["Cache.find", "protected"],
      ["Cache.get", "public"],
      ["Cache.read", "private"],
      ["joinParts", "internal"],
    ])
  })
})
