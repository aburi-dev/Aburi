---
"@aburi/types": minor
"@aburi/core": minor
"@aburi/lang-typescript": minor
"@aburi/effects-nest": minor
---

**effects-nest** keeps the event in `derivedBy`, so `emit("order.created")` and `emit("order.cancelled")` no longer record the same evidence: `effects-plugin:nest:EventEmitter2.emit:order.created`. A template's substitutions are `*`, and so is an event the call does not spell. For `@nestjs/cqrs`, `eventBus.publish(new OrderCreated(id))` records the class, `eventBus.publish:OrderCreated`. A reader that compares `derivedBy` with the shorter form needs the new one; no fingerprint reads it.

`CallCandidate` gains `constructedArgs`, optional and set by lang-typescript: per argument, the class a `new` expression constructs.
