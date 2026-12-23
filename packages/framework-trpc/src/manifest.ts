import { type FrameworkManifest, PLUGIN_SCHEMA_URL } from "@aburi/types"
import packageManifest from "../package.json" with { type: "json" }
import { TRPC_DERIVED_BY_PREFIX, type TrpcExtKind } from "./ext-kinds"

/** `id` is typed as `TrpcExtKind`, so an entry names only an extKind the classifier assigns. */
interface TrpcExtKindEntry {
  id: TrpcExtKind
  baseKind: "const"
  description: string
}

const EXT_KIND_ENTRIES: TrpcExtKindEntry[] = [
  {
    id: "framework:trpc:instance",
    baseKind: "const",
    description:
      "The tRPC instance — a const initialised by `initTRPC.create(...)`, configured on the way or not (`initTRPC.context<C>().create()`).",
  },
  {
    id: "framework:trpc:router",
    baseKind: "const",
    description:
      "A tRPC router — a const initialised by `router({...})` or `createTRPCRouter({...})`, on the instance or not, or by `mergeRouters(...)`.",
  },
  {
    id: "framework:trpc:procedure",
    baseKind: "const",
    description:
      "A tRPC procedure — a const initialised by a `query`, `mutation` or `subscription` handed its resolver, on a chain built from a procedure (`t.procedure`, or a name that is `procedure` or ends in `Procedure`).",
  },
  {
    id: "framework:trpc:base-procedure",
    baseKind: "const",
    description:
      "A reusable base procedure — a const initialised by `t.procedure`, or by `use`, `input`, `output`, `meta` or `concat` on a chain built from a procedure.",
  },
  {
    id: "framework:trpc:middleware",
    baseKind: "const",
    description:
      "A tRPC middleware — a const initialised by `middleware(fn)`, on the instance or not.",
  },
]

export const frameworkTrpcManifest: FrameworkManifest = {
  $schema: PLUGIN_SCHEMA_URL,
  name: "framework-trpc",
  version: packageManifest.version,
  type: "framework",
  engines: { aburi: "*" },
  provides: {
    effects: [],
    effectPrefixes: [],
    extKinds: EXT_KIND_ENTRIES,
    extKindPrefixes: [TRPC_DERIVED_BY_PREFIX],
    derivedByPrefixes: [TRPC_DERIVED_BY_PREFIX],
    frameworks: ["trpc"],
  },
}
