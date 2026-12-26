import {
  httpRequestClassification,
  importEdge,
  makeCall,
  makeCtx,
  reexportEdge,
} from "@aburi/test-support"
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
      "a method of the module a const requires",
      makeCall({ target: "axios.get", receiverCall: { target: "require", line: 1 } }),
      [AXIOS_NAMESPACE],
    ],
    [
      "the default instance a workspace barrel renames",
      makeCall({ target: "http.get" }),
      [
        importEdge({
          source: "./http",
          symbols: ["http"],
          origins: new Map([["http", "axios"]]),
          originNames: new Map([["http", "default"]]),
        }),
      ],
    ],
    ...["AxiosInstance", "AxiosStatic", "Axios"].map(
      (type): [string, CallCandidate, ImportEdge[]] => [
        `a receiver declared as ${type}`,
        makeCall({ target: "this.api.get", receiverType: type }),
        [importEdge({ source: "axios", symbols: [type] })],
      ],
    ),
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
    [
      "a call of a field declared as AxiosInstance, whose receiver is the class",
      makeCall({ target: "this.api", receiverType: "Orders", calleeType: "AxiosInstance" }),
      [importEdge({ source: "axios", symbols: ["AxiosInstance"] })],
    ],
    [
      "a call of an instance named as one of its methods",
      makeCall({ target: "this.request", receiverType: "Orders", calleeType: "AxiosInstance" }),
      [importEdge({ source: "axios", symbols: ["AxiosInstance"] })],
    ],
    [
      "a call of an instance a const holds",
      makeCall({ target: "api", calleeCall: { target: "axios.create", line: 1 } }),
      [AXIOS_DEFAULT],
    ],
    [
      "a call of an instance another module makes",
      makeCall({ target: "api" }),
      [importedApi(MADE_BY_CREATE)],
    ],
    [
      "a call of an instance read off a namespace import of the module that makes it",
      makeCall({ target: "lib.api", importedReceiver: true }),
      [
        importEdge({
          source: "./api",
          symbols: "*",
          namespaceBinding: "lib",
          values: new Map([["api", MADE_BY_CREATE]]),
        }),
      ],
    ],
    [
      "a method of the instance HttpService hands on, through a field",
      makeCall({ target: "this.http.axiosRef.get", receiverRootType: "HttpService" }),
      [NEST_HTTP],
    ],
    [
      "a method of the instance HttpService hands on, through a parameter",
      makeCall({ target: "http.axiosRef.get", receiverRootType: "HttpService", localHead: true }),
      [NEST_HTTP],
    ],
    [
      "a call of the instance HttpService hands on",
      makeCall({ target: "this.http.axiosRef", receiverType: "HttpService" }),
      [NEST_HTTP],
    ],
    [
      "a method of the instance a service another module declares hands on",
      makeCall({ target: "api.axiosRef.get", importedReceiver: true }),
      [
        importedApi({
          type: { written: "HttpService", source: "@nestjs/axios", imported: "HttpService" },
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
    [
      "a call of a name a scope declares over the import",
      makeCall({ target: "axios", localHead: true, argumentCount: 1, objectArgs: [{ url: "/a" }] }),
      [AXIOS_DEFAULT],
    ],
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
      "a call of a name a scope declares over an imported instance",
      makeCall({ target: "api", localHead: true }),
      [importedApi(MADE_BY_CREATE)],
    ],
    [
      "a call of HttpService, which is not callable",
      makeCall({ target: "this.http", receiverType: "Orders", calleeType: "HttpService" }),
      [NEST_HTTP],
    ],
    [
      "a call of a const holding what another call made",
      makeCall({ target: "send", calleeCall: { target: "makeSender", line: 1 } }),
      [AXIOS_DEFAULT],
    ],
    [
      "another member of HttpService",
      makeCall({ target: "this.http.interceptors.get", receiverRootType: "HttpService" }),
      [NEST_HTTP],
    ],
    [
      "a member of the instance HttpService hands on",
      makeCall({ target: "this.http.axiosRef.defaults.get", receiverRootType: "HttpService" }),
      [NEST_HTTP],
    ],
    [
      "a member named axiosRef of another type",
      makeCall({ target: "this.api.axiosRef.get", receiverRootType: "AxiosInstance" }),
      [importEdge({ source: "axios", symbols: ["AxiosInstance"] })],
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
      "GET for a request's config whose method is empty, which axios reads as none",
      makeCall({
        target: "axios.request",
        argumentCount: 1,
        objectArgs: [{ method: "", url: "/a" }],
      }),
      "GET:/a",
    ],
    [
      "a config's URL template, each substitution a *",
      makeCall({
        target: "axios",
        argumentCount: 1,
        objectArgs: [{ url: null }],
        objectTemplateArgs: [{ url: ["/orders/", "/items"] }],
      }),
      "GET:/orders/*/items",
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
    [
      "a URL the source does not spell beside a config, which only axios(url, config) takes",
      makeCall({
        target: "axios",
        argumentCount: 2,
        literalArgs: [null, null],
        objectArgs: [null, { method: "post" }],
      }),
      "POST:*",
    ],
  ])("reads %s", (_, call, request) => {
    expect(classify(call, [AXIOS_DEFAULT])).toMatchObject(
      httpRequestClassification("effects-plugin:axios", request),
    )
  })

  it("cuts a long URL in the evidence, and hands it whole to the matcher", () => {
    const call = makeCall({
      target: "axios",
      argumentCount: 1,
      objectArgs: [{ url: "a".repeat(121) }],
    })
    expect(classify(call, [AXIOS_DEFAULT])).toMatchObject({
      derivedBy: `effects-plugin:axios:GET:${"a".repeat(120)}...`,
      request: { protocol: "http", method: "GET", url: "a".repeat(121) },
    })
  })

  it.each<[string, CallCandidate, string]>([
    [
      "a relative URL under the baseURL the call's config names",
      makeCall({
        target: "axios.get",
        argumentCount: 2,
        literalArgs: ["/v1/charges", null],
        objectArgs: [null, { baseURL: "https://api.stripe.com/" }],
      }),
      "https://api.stripe.com/v1/charges",
    ],
    [
      "a relative URL under a baseURL that is a path",
      makeCall({
        target: "axios.post",
        argumentCount: 3,
        literalArgs: ["users", null, null],
        objectArgs: [null, null, { baseURL: "/api" }],
      }),
      "/api/users",
    ],
    [
      "an absolute URL past the baseURL, as axios sends it",
      makeCall({
        target: "axios.get",
        argumentCount: 2,
        literalArgs: ["//cdn.test/a.js", null],
        objectArgs: [null, { baseURL: "/api" }],
      }),
      "//cdn.test/a.js",
    ],
    [
      "a relative URL under a baseURL the source does not spell",
      makeCall({
        target: "axios.get",
        argumentCount: 2,
        literalArgs: ["/users", null],
        objectArgs: [null, { baseURL: null }],
      }),
      "*/users",
    ],
    [
      "a config's URL under the baseURL beside it",
      makeCall({
        target: "axios",
        argumentCount: 1,
        objectArgs: [{ url: "/users", baseURL: "/api/" }],
      }),
      "/api/users",
    ],
  ])("requests %s", (_, call, url) => {
    expect(classify(call, [AXIOS_DEFAULT])?.request).toMatchObject({ url })
  })

  it.each<[string, "high" | "medium", CallCandidate]>([
    [
      "a method handed more arguments than it takes",
      "medium",
      makeCall({ target: "axios.get", argumentCount: 3, literalArgs: ["/a", null, null] }),
    ],
    [
      "a call of axios handed a config and another argument",
      "medium",
      makeCall({ target: "axios", argumentCount: 2, objectArgs: [{ url: "/a" }, null] }),
    ],
    [
      "a call of axios handed a URL the source does not spell and a config",
      "high",
      makeCall({ target: "axios", argumentCount: 2, literalArgs: [null, null] }),
    ],
  ])("gives %s %s", (_, confidence, call) => {
    expect(classify(call, [AXIOS_DEFAULT])).toMatchObject({ confidence })
  })

  const headers = { headers: { members: { Authorization: null, "X-Trace": null } } }

  it.each<[string, string, Partial<CallCandidate>, string[]]>([
    [
      "the headers, the query and the credentials of a config",
      "axios.get",
      {
        argumentCount: 2,
        literalArgs: ["/a", null],
        outlineArgs: [
          null,
          {
            members: {
              ...headers,
              params: { members: { userId: null } },
              withCredentials: true,
              timeout: null,
            },
          },
        ],
      },
      ["headers.authorization", "headers.x-trace", "params.userId", "withCredentials"],
    ],
    [
      "a config past the body, which it does not read",
      "axios.post",
      {
        argumentCount: 3,
        literalArgs: ["/a", null, null],
        outlineArgs: [null, { members: { password: null } }, { members: headers }],
      },
      ["headers.authorization", "headers.x-trace"],
    ],
    [
      "a config the source does not spell",
      "axios.post",
      { argumentCount: 3, literalArgs: ["/a", null, null] },
      ["*"],
    ],
    ["a call handed none", "axios.post", { argumentCount: 2, literalArgs: ["/a", null] }, []],
  ])("reads the clauses of %s", (_label, target, overrides, clauses) => {
    const call = makeCall({ target, ...overrides })
    expect(classify(call, [AXIOS_DEFAULT])).toMatchObject({ clauses })
  })
})
