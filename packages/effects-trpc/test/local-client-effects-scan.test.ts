import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { symbolById, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { trpcEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("trpc-local-client")

const scanWorkspace = () =>
  scanWith(workspace.root, { languages: [langTypescriptPlugin], effects: [trpcEffectsPlugin] })

const CLIENT = [
  'import { createTRPCReact } from "@trpc/react-query"',
  'import type { AppRouter } from "../server/router"',
  "",
  "export const api = createTRPCReact<AppRouter>()",
  "export const formatDate = (date: Date) => date.toISOString()",
]

describe("scan — a tRPC client the workspace wraps in a module of its own", () => {
  it("classifies a call on the client the file imports from the wrapper", async () => {
    await workspace.writeSources({
      "src/utils/trpc.ts": CLIENT,
      "src/posts.ts": [
        'import { api } from "./utils/trpc"',
        "",
        "export function usePosts() {",
        "  return api.post.list.useQuery()",
        "}",
      ],
    })
    const usePosts = symbolById(await scanWorkspace(), "ts:src/posts.ts#usePosts")
    expect(usePosts.effects.map((effect) => [effect.id, effect.target, effect.confidence])).toEqual(
      [["network.rpc", "api.post.list.useQuery", "high"]],
    )
  })

  it("classifies the calls a component makes through the hooks the context's module exports", async () => {
    await workspace.writeSources({
      "src/utils/trpc.ts": [
        'import { createTRPCContext } from "@trpc/tanstack-react-query"',
        'import type { AppRouter } from "../server"',
        "",
        "export const { TRPCProvider, useTRPC, useTRPCClient } = createTRPCContext<AppRouter>()",
      ],
      "src/components/UserList.tsx": [
        'import { useMutation, useQuery } from "@tanstack/react-query"',
        'import { useTRPC, useTRPCClient } from "../utils/trpc"',
        "",
        "export default function UserList() {",
        "  const trpc = useTRPC()",
        '  const userQuery = useQuery(trpc.getUser.queryOptions({ id: "id_bilbo" }))',
        "  const userCreator = useMutation(trpc.createUser.mutationOptions())",
        "  const trpcClient = useTRPCClient()",
        '  const onClick = () => trpcClient.createUser.mutate({ name: "x" })',
        "  userCreator.mutate(null)",
        "  return <button onClick={onClick}>{userQuery.data}</button>",
        "}",
      ],
    })
    const userList = symbolById(await scanWorkspace(), "ts:src/components/UserList.tsx#UserList")
    expect(
      userList.effects.map(({ target, confidence, derivedBy }) => [target, confidence, derivedBy]),
    ).toEqual([
      ["trpc.getUser.queryOptions", "medium", "effects-plugin:trpc:query:getUser"],
      ["trpc.createUser.mutationOptions", "medium", "effects-plugin:trpc:mutation:createUser"],
      ["trpcClient.createUser.mutate", "high", "effects-plugin:trpc:mutation:createUser"],
    ])
  })

  it("classifies the calls on a client a field holds, constant or not", async () => {
    await workspace.writeSources({
      "src/posts.service.ts": [
        'import { createTRPCProxyClient, httpBatchLink } from "@trpc/client"',
        'import type { AppRouter } from "../server/router"',
        "",
        "export class PostsService {",
        "  private proxy = createTRPCProxyClient<AppRouter>({ links: [httpBatchLink({ url })] })",
        "",
        "  async rename(id: string) {",
        "    const post = await this.proxy.post.byId.query(id)",
        "    return this.proxy.post.update.mutate(post)",
        "  }",
        "}",
      ],
    })
    const rename = symbolById(await scanWorkspace(), "ts:src/posts.service.ts#PostsService.rename")
    expect(rename.effects.map(({ target, confidence }) => [target, confidence])).toEqual([
      ["this.proxy.post.byId.query", "high"],
      ["this.proxy.post.update.mutate", "high"],
    ])
  })

  it("reads what a field declared with a class of the workspace's holds by its names", async () => {
    await workspace.writeSources({
      "src/session.ts": [
        'import { TRPCClientError } from "@trpc/client"',
        'import { BehaviorSubject } from "rxjs"',
        "",
        "export class Session {",
        "  user$ = new BehaviorSubject(null)",
        "  isRefused(error: unknown) {",
        "    return error instanceof TRPCClientError",
        "  }",
        "}",
      ],
      "src/trpc.service.ts": [
        'import { createTRPCProxyClient, httpBatchLink } from "@trpc/client"',
        'import type { AppRouter } from "../server/router"',
        "",
        "export class TrpcService {",
        "  client = createTRPCProxyClient<AppRouter>({ links: [httpBatchLink({ url })] })",
        "}",
      ],
      "src/posts.component.ts": [
        'import { Session } from "./session"',
        'import { TrpcService } from "./trpc.service"',
        "",
        "export class PostsComponent {",
        "  constructor(private session: Session, private trpc: TrpcService) {}",
        "",
        "  load() {",
        "    this.session.user$.subscribe(render)",
        "    return this.trpc.client.post.list.query()",
        "  }",
        "}",
      ],
    })
    const load = symbolById(await scanWorkspace(), "ts:src/posts.component.ts#PostsComponent.load")
    expect(load.effects.map(({ target, confidence }) => [target, confidence])).toEqual([
      ["this.trpc.client.post.list.query", "high"],
    ])
    expect(load.calls.map((call) => call.target)).toEqual(["this.session.user$.subscribe"])
  })

  it("leaves a call on another name alone though the file imports from the wrapper", async () => {
    await workspace.writeSources({
      "src/utils/trpc.ts": CLIENT,
      "src/feed.ts": [
        'import { formatDate } from "./utils/trpc"',
        "",
        "export function useFeed(store: { feed: { latest: { useQuery(): unknown } } }) {",
        "  formatDate(new Date())",
        "  return store.feed.latest.useQuery()",
        "}",
      ],
    })
    const useFeed = symbolById(await scanWorkspace(), "ts:src/feed.ts#useFeed")
    expect(useFeed.effects).toEqual([])
  })
})
