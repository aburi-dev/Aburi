---
"@aburi/lang-typescript": patch
"@aburi/lang-python": patch
---

An empty constructor is dropped as `empty body`, as the empty method beside it is. The `constructor() { }` the Angular CLI writes in every component, and Python's `def __init__(self): pass`, stayed in the IR as Symbols that say nothing. A constructor that says something with no body is kept: one that takes a parameter, a `private` or `protected` one, which says who may construct the class, and one of a class that extends another, which stands in for the constructor it would inherit.

Against a stored IR an earlier release wrote, `aburi diff` reports each such constructor as removed. Scan the base again.
