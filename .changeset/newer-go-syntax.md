---
"@aburi/lang-go": minor
---

A function that uses `new` with a value (Go 1.26) or a method with type parameters (Go 1.27) is read. Either was a syntax error to the grammar, and the function around it could leave the IR without a trace, so a guard removed from it was in no report. A generic method's type parameters are in its signature, a call that writes its type arguments, `c.Get[int](key)`, reaches it, and `new(T{…})` gives a value the type `T` and `new(open())` what `open` returns.

A call through a field an embedded struct promotes, or a field of a struct written in place, `s.repo.Save()`, reaches the method of the field's type as one through a declared struct's own field does.
