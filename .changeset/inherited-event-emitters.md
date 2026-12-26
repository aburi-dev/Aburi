---
"@aburi/effects-nest": minor
---

A method a workspace class inherits from `EventEmitter2`, or from `@nestjs/cqrs`'s `EventBus`, publishes an event: `this.emit("order.created")` in `class Bus extends EventEmitter2`, as `super.emit(…)` did, and `this.bus.emit("order.shipped")` in a service handed a `Bus`, whose file imports nothing from the library. A stored IR reports these as effects added once, on the Symbols that make the calls and on their callers.
