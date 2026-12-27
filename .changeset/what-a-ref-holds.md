---
"@aburi/lang-typescript": minor
"@aburi/effects-prisma": minor
"@aburi/effects-drizzle": minor
---

A call through what a ref holds is no longer taken for a database write. `seenRef.current.delete(id)` beside `const seenRef = useRef(new Set())` has the shape of a call on a Prisma model named `current`, and `stateRef.current.update(next)` that of a Drizzle builder, so a component in a file that imports either was reported as writing to the database. Both plugins now leave such a call alone, unless the ref's type is the library's own.

The language plugin reads what a ref is declared or made to hold, React's and Preact's `current` and Vue's `value`: `useRef(new Map())`, `useRef<Editor>(null)`, `RefObject<Set<string>>`, `ref<Basket>()`. A call on a ref that holds an instance of a workspace class resolves to that class's method.
