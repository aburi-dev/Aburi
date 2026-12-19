# A page's server-side props lose their session check

A Next.js Pages Router invoice page whose `getServerSideProps` loads the invoice for the signed-in
customer. The change reads like a simplification: it drops the session lookup, looks the invoice up
by its id alone, and marks it viewed. It also lets anyone who knows an id read any customer's invoice,
and makes every page view a database write.

The report recognises `getServerSideProps` as the page's server data function and names the Slice
after it and the route its file spells, `/invoices/[id]`. Under it, the session guard and its
redirect are removed rules, the write reached through the new `markViewed` is an added effect, and
`findInvoice` losing its `customerId` parameter is an API change whose entry point is the same
`getServerSideProps`.
