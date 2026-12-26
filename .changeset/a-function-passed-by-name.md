---
"@aburi/types": minor
"@aburi/core": minor
"@aburi/markdown-projection": minor
"@aburi/lang-typescript": minor
"@aburi/lang-python": minor
"@aburi/lang-go": minor
"@aburi/lang-rust": minor
---

A function handed to another call by its name is a call of the function that hands it over. `xs.map(save)`, `useQuery({ queryFn: load })`, `<form action={createInvoice}>`, `Depends(get_db)`, `mux.HandleFunc("/a", s.list)` and `.map(User::new)` left no trace, while the same code written with an arrow, `xs.map((x) => save(x))`, reached `save` and its effects: rewriting one as the other reported a lost database write, and a write added behind a callback was in no caller. Such a reference is now an entry of `calls[]` with `passed: true`, where the name resolves to a function or a method the workspace declares, or to a variable that holds one (`const submit = action(async (form) => { … })`, `const later = debounce(save)`), and the function's effects propagate through it. Pages write it `passed by reference`. The two spellings compare as one call, so the rewrite reports no change in logic, and `config.suppress`, `config.keep` and a plugin's `dropCallees` apply to the name as they do to the call.

Compared with an IR stored by an earlier release, a symbol that hands a function over gains these calls once, and with them the effects behind them.

`BodyExtraction` of a language plugin takes an optional `passed`, the names a body hands to its calls, each with an optional `wrapped`, and an accessor's `derivedBy` holds `ACCESSOR_DERIVED_BY`, which Python's properties now carry. `@abstractproperty`, `@classproperty`, `@declared_attr` and `@hybrid_property` make a Python property as `@property` does.
