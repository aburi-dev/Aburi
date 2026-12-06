import { importEdge, makeCall, makeCtx, reexportEdge } from "@aburi/test-support"
import type { CallCandidate, ImportEdge, ImportedValue } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { classifyAxiosCall } from "../src/index"

const AXIOS_DEFAULT = importEdge({ source: "axios", symbols: ["default as axios"] })
const AXIOS_NAMESPACE = importEdge({ source: "axios", symbols: "*", namespaceBinding: "axios" })
const NEST_HTTP = importEdge({ source: "@nestjs/axios", symbols: ["HttpService"] })

/** `import { api } from "./api"`, where `./api` declares `api` to hold `value`. */
function importedApi(value: ImportedValue): ImportEdge {
  return importEdge({ source: "./api", symbols: ["api"], values: new Map([["api", value]]) })
}

const MADE_BY_CREATE: ImportedValue = {
  call: { written: "axios.create", source: "axios", imported: "default" },
}

const classify = (call: CallCandidate, imports: readonly ImportEdge[]) =>
  classifyAxiosCall(call, makeCtx({ imports: [...imports] }))

const derivedBy = (call: CallCandidate, imports: readonly ImportEdge[] = [AXIOS_DEFAULT]) =>
  classify(call, imports)?.derivedBy

describe("classifyAxiosCall — which calls are axios requests", () => {
  it.each<[string, CallCandidate, readonly ImportEdge[]]>([
    ["a method of the default instance", makeCall({ target: "axios.get" }), [AXIOS_DEFAULT]],
    [
      "the default instance under another name",
      makeCall({ target: "http.post" }),
      [importEdge({ source: "axios", symbols: ["default as http"] })],
    ],
    [
      "a method of a namespace import, which CommonJS makes the default instance",
      makeCall({ target: "axios.get" }),
      [AXIOS_NAMESPACE],
    ],
    ["a call of the default instance", makeCall({ target: "axios" }), [AXIOS_DEFAULT]],
    [
      "the default instance a workspace barrel passes on",
      makeCall({ target: "axios.get" }),
      [
        importEdge({
          source: "./http",
          symbols: ["default as axios"],
          origins: new Map([["default", "axios"]]),
        }),
      ],
    ],
    [
      "an instance a const holds what axios.create made",
      makeCall({ target: "api.get", receiverCall: { target: "axios.create", line: 1 } }),
      [AXIOS_DEFAULT],
    ],
    [
      "a request read straight off axios.create",
      makeCall({ target: "axios.create.get", receiverCall: { target: "axios.create", line: 1 } }),
      [AXIOS_DEFAULT],
    ],
    [
      "a receiver declared as an AxiosInstance",
      makeCall({ target: "this.api.get", receiverType: "AxiosInstance" }),
      [importEdge({ source: "axios", symbols: ["AxiosInstance"] })],
    ],
    [
      "NestJS's HttpService",
      makeCall({ target: "this.http.get", receiverType: "HttpService" }),
      [NEST_HTTP],
    ],
    [
      "an instance another module makes with axios.create",
      makeCall({ target: "api.get", importedReceiver: true }),
      [importedApi(MADE_BY_CREATE)],
    ],
    [
      "an instance another module declares as an AxiosInstance",
      makeCall({ target: "api.get", importedReceiver: true }),
      [
        importedApi({
          type: { written: "AxiosInstance", source: "axios", imported: "AxiosInstance" },
        }),
      ],
    ],
    [
      "an instance read off a namespace import of the module that makes it",
      makeCall({ target: "lib.api.get", importedReceiver: true }),
      [
        importEdge({
          source: "./api",
          symbols: "*",
          namespaceBinding: "lib",
          values: new Map([["api", MADE_BY_CREATE]]),
        }),
      ],
    ],
  ])("classifies %s as network.http at high", (_, call, imports) => {
    expect(classify(call, imports)).toMatchObject({ effectId: "network.http", confidence: "high" })
  })

  it.each<[string, CallCandidate, readonly ImportEdge[]]>([
    [
      "a name a scope declares over the import",
      makeCall({ target: "axios.get", localHead: true }),
      [AXIOS_DEFAULT],
    ],
    ["a global named axios", makeCall({ target: "axios.get", unboundHead: true }), []],
    ["the call that makes an instance", makeCall({ target: "axios.create" }), [AXIOS_DEFAULT]],
    ["a helper of axios", makeCall({ target: "axios.isAxiosError" }), [AXIOS_DEFAULT]],
    ["a construction", makeCall({ target: "axios.get", inNew: true }), [AXIOS_DEFAULT]],
    [
      "another package's default export",
      makeCall({ target: "http.get" }),
      [importEdge({ source: "ky", symbols: ["default as http"] })],
    ],
    [
      "a re-export of another package",
      makeCall({ target: "http.get" }),
      [reexportEdge("ky", "default as http")],
    ],
    [
      "a const holding what another call made",
      makeCall({ target: "cache.get", receiverCall: { target: "makeCache", line: 1 } }),
      [AXIOS_DEFAULT],
    ],
    [
      "a receiver declared with another type, whatever it is named",
      makeCall({ target: "axios.get", receiverType: "Map" }),
      [AXIOS_DEFAULT],
    ],
    [
      "a receiver declared with another package's HttpService",
      makeCall({ target: "this.http.get", receiverType: "HttpService" }),
      [importEdge({ source: "@angular/common/http", symbols: ["HttpService"] })],
    ],
    [
      "a name a workspace module declares beside its axios import",
      makeCall({ target: "cache.get", importedReceiver: true }),
      [
        importEdge({
          source: "./api",
          symbols: ["cache"],
          upstream: new Map([["cache", ["axios"]]]),
        }),
      ],
    ],
    [
      "an instance another package makes",
      makeCall({ target: "api.get", importedReceiver: true }),
      [importedApi({ call: { written: "ky.create", source: "ky", imported: "default" } })],
    ],
    [
      "a member of an imported instance",
      makeCall({ target: "api.defaults.get", importedReceiver: true }),
      [importedApi(MADE_BY_CREATE)],
    ],
    [
      "a method no request goes through",
      makeCall({ target: "api.getUri", importedReceiver: true }),
      [importedApi(MADE_BY_CREATE)],
    ],
  ])("leaves %s alone", (_, call, imports) => {
    expect(classify(call, imports)).toBeNull()
  })
})

describe("classifyAxiosCall — the request's method and URL", () => {
  it.each<[string, CallCandidate, string]>([
    [
      "the method a verb sends and its URL",
      makeCall({ target: "axios.delete", argumentCount: 1, literalArgs: ["/users/1"] }),
      "DELETE:/users/1",
    ],
    [
      "a template's text, each substitution a *",
      makeCall({
        target: "axios.post",
        argumentCount: 2,
        literalArgs: [null, null],
        templateArgs: [["/users/", "/roles"], null],
      }),
      "POST:/users/*/roles",
    ],
    [
      "a form's verb as the method it sends",
      makeCall({ target: "axios.putForm", argumentCount: 2, literalArgs: ["/avatar", null] }),
      "PUT:/avatar",
    ],
    [
      "the verb's method over the one a config names",
      makeCall({
        target: "axios.get",
        argumentCount: 2,
        literalArgs: ["/a", null],
        objectArgs: [null, { method: "post" }],
      }),
      "GET:/a",
    ],
    [
      "no URL for one the source does not spell",
      makeCall({ target: "axios.get", argumentCount: 1, literalArgs: [null] }),
      "GET:*",
    ],
    [
      "a request's config: its method upper-cased, and its URL",
      makeCall({
        target: "axios.request",
        argumentCount: 1,
        literalArgs: [null],
        objectArgs: [{ method: "patch", url: "/users/1", data: null }],
      }),
      "PATCH:/users/1",
    ],
    [
      "GET for a request's config that names no method",
      makeCall({ target: "axios.request", argumentCount: 1, objectArgs: [{ url: "/a" }] }),
      "GET:/a",
    ],
    [
      "no method for a config's method that is not a literal",
      makeCall({
        target: "axios.request",
        argumentCount: 1,
        objectArgs: [{ method: null, url: null }],
      }),
      "*:*",
    ],
    [
      "nothing of a config that is not an object literal",
      makeCall({ target: "axios.request", argumentCount: 1, literalArgs: [null] }),
      "*:*",
    ],
    [
      "a call of axios handed its config",
      makeCall({ target: "axios", argumentCount: 1, objectArgs: [{ method: "post", url: "/a" }] }),
      "POST:/a",
    ],
    [
      "a call of axios handed a URL and a config",
      makeCall({
        target: "axios",
        argumentCount: 2,
        literalArgs: ["/a", null],
        objectArgs: [null, { method: "put" }],
      }),
      "PUT:/a",
    ],
    [
      "GET for a call of axios handed a URL alone",
      makeCall({ target: "axios", argumentCount: 1, literalArgs: ["/a"] }),
      "GET:/a",
    ],
    [
      "nothing of a call of axios handed neither, which may be a config naming any method",
      makeCall({ target: "axios", argumentCount: 1, literalArgs: [null] }),
      "*:*",
    ],
  ])("reads %s", (_, call, request) => {
    expect(derivedBy(call)).toBe(`effects-plugin:axios:${request}`)
  })

  it("gives a call with more arguments than the method takes medium", () => {
    const call = makeCall({
      target: "axios.get",
      argumentCount: 3,
      literalArgs: ["/a", null, null],
    })
    expect(classify(call, [AXIOS_DEFAULT])).toMatchObject({ confidence: "medium" })
  })
})
