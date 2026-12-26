# @aburi/effects-stripe

Stripe effect plugin for `@aburi/core`. Classifies a call of the Stripe API into
the core `network.http` effect, by its resource and its method.

```ts
await stripe.charges.create({ amount, currency }, { idempotencyKey: order })
// network.http `stripe.charges.create`, effects-plugin:stripe:charges.create
// clauses `amount`, `currency`, `idempotencyKey`
```

The clauses go into the IR beside the effect, so a charge that loses its
idempotency key is a logic change in `aburi diff`. They are the keys of the
parameters and of the request's options, `*` for either where the call does not
spell it, and never values.

## Calls

Any method of any resource of the client: the API gains resources with every
release, so the plugin holds no list of them. A namespace is part of the
resource (`checkout.sessions.create`), and the first version's is left out
(`stripe.v1.customers.retrieve` is `customers.retrieve`). A list is one call,
however it is paged. `rawRequest` is read too, and so is what the browser's
client asks (`confirmPayment`, `createPaymentMethod`, `redirectToCheckout` …),
from `loadStripe` and `useStripe`.

`webhooks.constructEvent` reads what was sent to your program,
`oauth.authorizeUrl` builds an address and `on` listens to the client, so none
is an effect.

## Clients

What the source declares places a client at `high`: `new Stripe(key)`, a value
declared `Stripe`, or what an imported name holds. Where it declares nothing, a
name holding the word `stripe` does, a function's included
(`getStripe().charges.create(…)`), at `medium` and in any file, for the verbs
most resources share (`create`, `retrieve`, `list` …). A function your own
module or object of that name holds is a call of yours, and what it does
reaches the caller.

## Known limitations

- **A client under another name with nothing to declare it is not placed**, as
  `const payments = getPayments()` holds.

## Install

```bash
pnpm add -D @aburi/effects-stripe
```

## Usage

```ts
import { stripeEffectsPlugin } from "@aburi/effects-stripe"
```

Or by name in `aburi.json`:

```json
{ "effects": ["effects-stripe"] }
```

`aburi init` lists it for a workspace that depends on `stripe`,
`@stripe/stripe-js` or `@stripe/react-stripe-js`.

## See also

- [`docs/design/effect-plugin.md`](../../docs/design/effect-plugin.md)
