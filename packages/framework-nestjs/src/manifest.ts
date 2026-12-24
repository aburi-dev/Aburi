import { type FrameworkManifest, PLUGIN_SCHEMA_URL } from "@aburi/types"
import packageManifest from "../package.json" with { type: "json" }

export const FRAMEWORK_NESTJS_PLUGIN_NAME = "framework-nestjs"

export const NESTJS_DERIVED_BY_PREFIX = "framework:nestjs"

export const frameworkNestjsManifest: FrameworkManifest = {
  $schema: PLUGIN_SCHEMA_URL,
  name: FRAMEWORK_NESTJS_PLUGIN_NAME,
  version: packageManifest.version,
  type: "framework",
  engines: { aburi: "*" },
  provides: {
    effects: [],
    effectPrefixes: [],
    extKinds: [
      {
        id: "framework:nestjs:module",
        baseKind: "class",
        description: "NestJS module class declared with @Module.",
      },
      {
        id: "framework:nestjs:controller",
        baseKind: "class",
        description: "NestJS controller class declared with @Controller.",
      },
      {
        id: "framework:nestjs:provider",
        baseKind: "class",
        description: "NestJS injectable provider declared with @Injectable.",
      },
      {
        id: "framework:nestjs:filter",
        baseKind: "class",
        description: "NestJS exception filter declared with @Catch.",
      },
      {
        id: "framework:nestjs:resolver",
        baseKind: "class",
        description: "NestJS GraphQL resolver class declared with @Resolver from @nestjs/graphql.",
      },
      {
        id: "framework:nestjs:gateway",
        baseKind: "class",
        description: "NestJS WebSocket gateway class declared with @WebSocketGateway.",
      },
      {
        id: "framework:nestjs:route",
        baseKind: "method",
        description:
          "NestJS route handler declared with an HTTP verb or @Sse decorator, a microservice / WebSocket / gRPC pattern decorator, or a GraphQL operation decorator from @nestjs/graphql.",
      },
    ],
    extKindPrefixes: ["framework:nestjs"],
    derivedByPrefixes: [NESTJS_DERIVED_BY_PREFIX],
    frameworks: ["nestjs"],
  },
}
