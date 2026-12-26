---
"@aburi/markdown-projection": minor
---

A builder chain no longer fills a report's widest rows. A call's target holds every call before it, so a CLI definition read `new Command().option.option.option…` twenty times over. A segment repeated three times or more in a run is written once with its count, `option×21`, and a target still longer than 120 characters keeps its start and the member it calls. This holds for `diff.md` and the component pages; the IR and `aburi explain` keep each target whole.
