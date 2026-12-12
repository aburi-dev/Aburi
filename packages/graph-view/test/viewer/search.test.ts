import { describe, expect, it } from "vitest"
import { qualifiedNameOf, searchSymbols } from "../../src/viewer/search"

const IDS = [
  "ts:src/orders/service.ts#OrderService.place",
  "ts:src/orders/service.ts#OrderService.placeAll",
  "ts:src/orders/service.ts#OrderService",
  "ts:src/billing/invoice.ts#replaceInvoice",
  "ts:src/place.ts#helper",
  "py:app/orders.py#Orders::place",
]

describe("searchSymbols", () => {
  it.each([
    [
      "the name itself, shorter first, then a name it starts, then a name it is part of, then a file",
      "place",
      [
        "py:app/orders.py#Orders::place",
        "ts:src/orders/service.ts#OrderService.place",
        "ts:src/orders/service.ts#OrderService.placeAll",
        "ts:src/billing/invoice.ts#replaceInvoice",
        "ts:src/place.ts#helper",
      ],
    ],
    [
      "a qualified name it starts, shorter first",
      "orderservice",
      [
        "ts:src/orders/service.ts#OrderService",
        "ts:src/orders/service.ts#OrderService.place",
        "ts:src/orders/service.ts#OrderService.placeAll",
      ],
    ],
    ["whatever the case", "REPLACEINVOICE", ["ts:src/billing/invoice.ts#replaceInvoice"]],
    ["nothing for blank text", "   ", []],
    ["nothing for text no id holds", "refund", []],
  ])("ranks %s", (_, query, expected) => {
    expect(searchSymbols(IDS, query)).toEqual(expected)
  })

  it("lists at most the limit", () => {
    expect(searchSymbols(IDS, "place", 2)).toHaveLength(2)
  })
})

describe("qualifiedNameOf", () => {
  it.each([
    ["ts:src/a.ts#Orders.place", "Orders.place"],
    ["py:app/orders.py#Orders::place", "Orders::place"],
    ["no-hash", "no-hash"],
  ])("reads %s as %s", (id, expected) => {
    expect(qualifiedNameOf(id)).toBe(expected)
  })
})
