# A form action stops checking whose order it cancels

A SvelteKit page that lets a customer cancel an order. The change reads like a shortcut in the `cancel`
form action: it updates the order straight from the route parameter instead of loading it first, and the
403 for someone else's order goes with the lookup.

Aburi reads each member of the exported `actions` object as an entry point of its own, so the report puts
the change on `actions.cancel`: the ownership guard under removed rules, the read that fed it under removed
effects, and the `error` call it no longer makes. The login redirect is still there and the report leaves it
alone, and says of the `actions` object that only a member listed on its own changed.
