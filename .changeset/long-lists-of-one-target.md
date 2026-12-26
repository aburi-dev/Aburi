---
"@aburi/diff": patch
---

Comparing two versions of a Symbol that makes thousands of calls, effects or rules of one kind no longer takes time and memory that grow with the square of their number. Deleting one line of a seed script with 6,000 writes to one table took `aburi diff` 6.5 seconds.

A diff that removed nothing no longer groups every head Symbol by its logic to look for duplicates.
