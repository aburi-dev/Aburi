# A route module stops running its membership check

A React Router project page whose route module runs `requireMember` as middleware: before its
`loader` reads the project and its `action` renames it, the middleware looks up the session and the
caller's membership and redirects anyone who is not a member (the app turns middleware on in
`react-router.config.ts`, as React Router 7 asks). The change deletes two lines, the
`middleware` export and its import, and leaves the data functions as they were.

The report puts the loss on both functions the middleware guarded: `loader` and `action` each lose
`requireMember` from their middleware, and with it the session and membership reads that reached
them through it. Both are entry points, which a request reaches directly, and the removed
`middleware` export is listed with the array it held.
