---
"@aburi/framework-react-router": patch
---

`ignoredRouteFiles` is matched with minimatch 11, out of the range of the minimatch advisories GHSA-g3hv-75wg-m249 (denial of service through globparts amplification) and GHSA-c859-jr93-m5j4 (`escape()` output that matches more or less than its input). A glob holding more than one `**` with sections of different lengths between them, such as `routes/a/**/b/**`, now leaves out every file it names; under minimatch 10 it missed some.
