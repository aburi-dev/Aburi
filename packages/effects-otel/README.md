# @aburi/effects-otel

OpenTelemetry plugin for `@aburi/core`. Drops every call into
`@opentelemetry/api` and `@opentelemetry/api-logs`, and every call on a tracer,
span, meter, instrument, context or logger they hand out, from `effects[]` and
`calls[]`. A span or a counter is not what a reviewer reads a diff for, so a
change that only adds tracing leaves the method's calls as they were. The
plugin classifies nothing and declares no effects.

## What it drops

| Placed by | Example |
|---|---|
| a call of a function the API exports, or on an API it holds | `trace.getTracer("orders")`, `context.with(ctx, run)`, `propagation.inject(context.active(), headers)`, `isSpanContextValid(…)` |
| a type the API exports, or a class of your own that extends one | `span.setAttribute(…)` beside `span: Span`; `this.tracer.startSpan(…)` beside `tracer: Tracer` |
| the call that made the receiver, through what it gives back | `trace.getTracer("a").startSpan("x").end()`; `counter.add(1)` beside `const counter = meter.createCounter("c")` |
| what an imported name holds | `tracer.startActiveSpan(…)` beside `import { tracer } from "./tracing"`, where `tracing.ts` writes `export const tracer = trace.getTracer("orders")` |
| its name, with a method of what it names | `span.end()` in the callback `startActiveSpan` hands its span, `rootSpan.recordException(…)`, `requestCounter.add(1)`: a last word `span`, `tracer`, `meter`, `counter`, `histogram` or `gauge`, with a method of a span, a tracer, a meter or an instrument |

A name places a receiver only in a file that reaches the API: one that imports
it, or imports anything from a module of yours that does, as a file that
imports only `tracer` from `./tracing` does. A type, the call that made the
receiver and what an imported name holds decide alone, so `counter.add(1)`
beside `counter: Set<number>` stays in `calls[]`. A name an import binds is
never placed by its name: `requestCounter.add(1)` beside
`import { requestCounter } from "./metrics"` is placed only by what
`metrics.ts` declares it to hold, and `span.end()` beside
`import * as span from "./span"` stays in `calls[]`. A member that gives back the
caller's own value is not followed: `order.save()` beside
`const order = tracer.startActiveSpan("x", () => newOrder())` stays in
`calls[]`, and so does `span.add(x)`, which no span has.

## Known limitations

- **A value made through a constant of the module, and then exported,** is not
  placed: `export const placed = meter.createCounter("p")` beside
  `const meter = metrics.getMeter("orders")` is read through `meter`, which the
  importing file is not handed, so `placed.add(1)` stays in `calls[]`.
- **A class field with neither a type nor `readonly`** is placed by its name:
  `this.hitCounter.add(1)` beside `private hitCounter = new HitCounter()` is
  dropped, where the same field `readonly`, or with a type, is kept: its class
  is your own.
- **A tracer or a span a function of your own gives back is not placed:**
  `getTracer().startSpan("x")` stays in `calls[]`.
- **The SDK packages** (`@opentelemetry/sdk-node`, the instrumentations and
  exporters) are not read: their calls are set-up code, which a reviewer reads.

`config.suppress` drops a call these leave in `calls[]` by its spelling, and
`config.keep` keeps one they drop.

## Install

```bash
pnpm add -D @aburi/effects-otel
```

## Usage

```ts
import { otelEffectsPlugin } from "@aburi/effects-otel"
```

Or by name in `aburi.json`:

```json
{ "effects": ["effects-otel"] }
```

`aburi init` lists it for a workspace that depends on `@opentelemetry/api` or
`@opentelemetry/api-logs`.

## See also

- [`docs/design/effect-plugin.md`](../../docs/design/effect-plugin.md)
