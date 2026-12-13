import { describe, expect, it } from "vitest"
import { thresholdInHundredths } from "../src/index"

describe("thresholdInHundredths", () => {
  it("reads every threshold written with at most two decimal places as its hundredths", () => {
    const hundredths = Array.from({ length: 101 }, (_, index) => index)
    expect(
      hundredths.map((count) => thresholdInHundredths(JSON.parse(`${count / 100}`) as number)),
    ).toEqual(hundredths)
    expect(thresholdInHundredths(JSON.parse("0.290") as number)).toBe(29)
  })

  it.each([
    0.855,
    0.001,
    0.8500000000000001,
    -0.01,
    1.01,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
  ])("refuses %d", (value) => {
    expect(thresholdInHundredths(value)).toBeUndefined()
  })
})
