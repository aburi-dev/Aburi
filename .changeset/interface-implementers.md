---
"@aburi/types": minor
"@aburi/lang-typescript": minor
"@aburi/core": minor
---

A call through a receiver declared with an interface or a type alias now resolves, without a language server, to the member every class that implements the type reaches, at `medium` confidence: `this.repo.find(id)` beside `repo: UserRepository` reaches `PgRepository.find` when `PgRepository` is the one class whose `implements` names `UserRepository`, directly or through an interface that extends it. A class that extends it without overriding the member agrees with it, an abstract member gives way to the one subclass that implements it, and a class a test file declares counts only for a caller in a test file. Where the classes reach different members, the call stays unresolved as before.

The TypeScript plugin reports the names a class's `implements` and an interface's `extends` write as the new `SymbolCandidate.interfaces`, which the IR does not carry.
