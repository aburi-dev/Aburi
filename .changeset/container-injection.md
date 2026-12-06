---
"@aburi/types": minor
"@aburi/core": minor
"@aburi/framework-nestjs": minor
---

A call through a member a NestJS container fills now resolves, without a language server, to the class the container constructs for it, at `medium` confidence: `this.repo.save(dto)` in `UsersService`, whose constructor declares `@Inject(USER_REPO) private readonly repo: UserRepository`, reaches `PrismaUserRepository.save` when a module registers `{ provide: USER_REPO, useClass: PrismaUserRepository }`, however many classes implement `UserRepository`. A token is a name, bound where each file writes it, or a string; a parameter property with no `@Inject` is filled by its type, a `useExisting` brings the other token's registrations, an array a `const` of the module's file holds is read where `providers` names or spreads it (`providers: [...services, ...repositories]`), and so is a provider object a `const` holds where `providers` lists its name; a value is read past `as`, `satisfies` and `!`, and a conditional as both of its branches. A module a test file declares counts only for a caller in a test file. Where the modules register the token to classes that reach different members, to a value or a factory, or to a token no module registers, and where a subclass of the caller's class declares its own constructor, the call resolves through its declared type as before.

A framework plugin reports what its container injects and registers as the new `SymbolClassification.injections` (on a constructor) and `providers` (on the class that registers tokens), which the IR does not carry.
