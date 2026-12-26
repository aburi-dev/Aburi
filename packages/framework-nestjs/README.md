# @aburi/framework-nestjs

NestJS framework plugin for `@aburi/core`. Classifies Symbols the language
plugin discovers as NestJS-specific extKinds and toggles decorator boundaries
so the scan pipeline knows which methods are externally-observable entry
points.

Recognised vocabulary:

| Source shape | `extKind` |
|---|---|
| `@Module()` | `framework:nestjs:module` |
| `@Controller()` | `framework:nestjs:controller` |
| `@Injectable()` | `framework:nestjs:provider` |
| `@Catch()` | `framework:nestjs:filter` |
| `@Resolver()` from `@nestjs/graphql` | `framework:nestjs:resolver` |
| `@WebSocketGateway()` | `framework:nestjs:gateway` |
| `@Get / @Post / @Put / @Delete / @Patch / @Options / @Head / @Search / @All / @Sse` | `framework:nestjs:route` (method) |
| `@MessagePattern / @EventPattern / @SubscribeMessage` | `framework:nestjs:route` (method) |
| `@GrpcMethod / @GrpcStreamMethod / @GrpcStreamCall` | `framework:nestjs:route` (method) |
| `@Query / @Mutation / @Subscription / @ResolveField / @ResolveReference` from `@nestjs/graphql` | `framework:nestjs:route` (method) |
| `@Cron / @Interval / @Timeout` from `@nestjs/schedule`, `@OnEvent` from `@nestjs/event-emitter` | boundary flag only (method) |
| `@UseGuards / @UseInterceptors / @UsePipes / @UseFilters` | boundary flag only (method, or a controller, resolver or gateway class) |

Boundary decorators mark the Symbol as an observable entry point — `@aburi/core`'s
drop rules exempt these from the "empty body / no rules" drop path so route
handlers, and a scheduled or event handler with nothing in it yet, always survive
into the IR. A guard, interceptor, pipe or filter on a class is flagged where
NestJS runs it around the class's handlers: on a controller, a resolver or a
gateway, not on a provider. A method's `derivedBy` names what it is, most telling
first: `framework:nestjs:route:<decorator>`, then
`framework:nestjs:trigger:<decorator>` for a scheduled or event handler, then
`framework:nestjs:handler:<decorator>`.

A decorator is matched on the name it was imported under, and graded by where
the scan traced it: `high` from `@nestjs/*`, `medium` from any other module, and
not classified at all from another framework whose decorators share these names
(`routing-controllers`, `tsoa`, and the packages under `@angular/`,
`@decorators/`, `@foal/`, `@inversifyjs/`, `@midwayjs/`, `@overnightjs/`,
`@tsed/` and `@tsoa/`). A decorator no import binds is taken at its written
name, at `high`. The names other libraries give a meaning of their own
(`Query` is also `@nestjs/common`'s parameter decorator, `Resolver` and
`Mutation` are type-graphql's, `Timeout` and `Cron` are common words) count only
when the scan traces them to the package the table names; written unbound, or
from anywhere else, they classify nothing. Anywhere else includes a barrel that
reaches them through `export *` and an import of a workspace package's name,
which the scan does not follow: a barrel that re-exports them by name
(`export { Cron } from "@nestjs/schedule"`) keeps them.

## Routes

A route method declares the endpoints it serves, which the scan writes to its `routes` and
matches requests to: each path of its class's `@Controller` joined with each path of its route
decorator, behind `*/`, since a global prefix and URI versioning are set where the app is
created. `@Controller("billing")` and `@Get(":id")` serve `GET */billing/{id}`, `@All()` every
method, `@Sse()` `GET`. Of a method under two route decorators only the topmost serves, as
NestJS keeps what the decorator it applies last writes. A path with an optional parameter or group
(`:id?`, `{/:id}`) is served with it and without. A path held in a variable, or one with a
pattern-checked parameter, declares no route.

A controller serves the routes it inherits as NestJS does: with `@Get("list")` on a `BaseCrud`,
`@Controller("birds") class BirdsController extends BaseCrud` makes `BaseCrud.list` serve
`GET */birds/list`, and every other controller that extends it adds its own path to that list. One
that overrides the method serves what the override's own decorators say. The base may be in another
file of the workspace, and needs no `@Controller`. A class that extends a controller and writes no
`@Controller` itself is not read as one, though NestJS serves it where a module lists it.
[`endpoint-matching.md`](../../docs/design/endpoint-matching.md) has the contract.

## Install

```bash
pnpm add -D @aburi/framework-nestjs
```

## Usage

```ts
import { nestjsFrameworkPlugin } from "@aburi/framework-nestjs"
```

`aburi init` writes `"framework-nestjs"` into `aburi.json` under `frameworks`,
which is the plugin manifest name the loader resolves (to `@aburi/framework-nestjs`
via the bare-name prefix — see
[`docs/extend/plugin-development.md`](../../docs/extend/plugin-development.md)). The short
framework id `"nestjs"` that component autodetect uses stays inside
`components[].frameworks`; the two fields carry different vocabularies and no
hand-editing is needed.

## See also

- [`docs/design/lang-plugin.md`](../../docs/design/lang-plugin.md) — the framework `classifySymbol` contract this plugin implements.
- [`docs/design/extension-vocab.md`](../../docs/design/extension-vocab.md) — how framework `extKind` namespaces (`framework:nestjs:*`) plug into the shared vocab.
- [`docs/design/drop-list.md`](../../docs/design/drop-list.md)
