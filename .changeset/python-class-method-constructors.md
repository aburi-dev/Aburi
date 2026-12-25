---
"@aburi/core": minor
"@aburi/lang-python": minor
---

A Python class method that returns `cls()` gives back a value of its class, so a method called on the result resolves. In `self.repo = Repo.create()`, `self.repo.save()` reached nothing, because `return cls()` read as a call of a parameter. `cls()` itself now resolves to the class, a class method annotated `-> Self` gives back a value of the class it is called on, and a name or an attribute that holds `cls()` has the class's type.

An attribute whose one assignment holds a call's result is read through that call, whatever function it calls, as a local already was. A method called on the result in place, `make().save()`, resolves where `make` is imported too.
