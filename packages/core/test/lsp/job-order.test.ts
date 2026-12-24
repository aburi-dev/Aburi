import { describe, expect, it } from "vitest"
import { askInJobOrder } from "../../src/lsp/job-order"

/** Asks `jobs` two at a time and answers with what each step was told, in order. */
async function trace(
  jobs: readonly string[],
  ask: (job: string) => Promise<string>,
  mayAsk: () => boolean = () => true,
): Promise<{ steps: string[]; rejection: unknown }> {
  const steps: string[] = []
  const rejection = await askInJobOrder({
    jobs,
    concurrency: 2,
    mayAsk: () => {
      steps.push("may ask")
      return mayAsk()
    },
    ask: (job) => {
      steps.push(`ask ${job}`)
      return ask(job)
    },
    read: (job, answer) => {
      steps.push(`read ${job}: ${answer}`)
      return answer !== "stop"
    },
  }).then(
    () => null,
    (error: unknown) => error,
  )
  return { steps, rejection }
}

const only = (steps: readonly string[], kind: string): string[] =>
  steps.filter((step) => step.startsWith(kind))

describe("askInJobOrder", () => {
  it("asks whether it may only ahead of a job", async () => {
    const { steps } = await trace(["a", "b", "c"], async (job) => job)

    expect(only(steps, "may ask")).toHaveLength(3)
    expect(only(steps, "read")).toEqual(["read a: a", "read b: b", "read c: c"])
  })

  it("starts no job past one it may not ask, and reads what was asked", async () => {
    let left = 1
    const { steps } = await trace(
      ["a", "b", "c"],
      async (job) => job,
      () => left-- > 0,
    )

    expect(only(steps, "ask")).toEqual(["ask a"])
    expect(only(steps, "read")).toEqual(["read a: a"])
  })

  it("reads no answer past one it is told to stop at", async () => {
    const { steps } = await trace(["a", "b", "c", "d"], async (job) => (job === "b" ? "stop" : job))

    expect(only(steps, "read")).toEqual(["read a: a", "read b: stop"])
  })

  it.each<[string, (job: string) => Promise<string>]>([
    ["rejects", async (job) => (job === "c" ? job : Promise.reject(new Error(`no ${job}`)))],
    [
      "throws",
      (job) => {
        if (job !== "c") throw new Error(`no ${job}`)
        return Promise.resolve(job)
      },
    ],
  ])("reads the rest where a job %s, then rejects as the first did", async (_, ask) => {
    const { steps, rejection } = await trace(["a", "b", "c"], ask)

    expect(only(steps, "read")).toEqual(["read c: c"])
    expect(rejection).toEqual(new Error("no a"))
  })
})
