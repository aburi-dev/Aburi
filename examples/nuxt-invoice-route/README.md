# A Nuxt endpoint stops checking for billing admins

A Nuxt app whose `DELETE /api/invoices/:id` runs two checks ahead of the delete, through the
`onRequest` hooks of its event handler: one that the caller is signed in, and one that they are an
admin of the billing team. The change takes the second out of the list, which reads like a
one-word edit to an array.

Aburi reads the file under `server/api` as a Nitro server route, and what its handler object runs
ahead of it as the route's middleware. So the report puts the change on the route: the
`requireBillingAdmin` middleware removed, the call to it gone, and with it the membership read that
used to stand between any signed-in user and the delete.
