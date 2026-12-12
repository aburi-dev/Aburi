---
"@aburi/cli": minor
"@aburi/core": minor
---

Add `aburi doctor`, which checks what a scan and a ref diff depend on without scanning, and reports every problem it can reach on its own line rather than stopping at the first: the config, each plugin entry loaded and initialized one at a time, an `engines.aburi` range the CLI is outside, a language, framework or dependency of the workspace no listed plugin reads (naming the first-party plugin that would), a framework plugin nothing uses, each language server `lsp.enabled` starts (does it answer `initialize`?), and what `aburi diff <base>..<head>` needs from git. `--json` writes the findings as one object; it exits 1 when a check fails.

`@aburi/core` exports what it uses: `probeLspServer`, which starts a configured language server, sends `initialize` and shuts it down, saying why when it does not answer; `detectDependencyNames`, the manifests' dependency names without the language census; `frameworksSignalledBy`; `languageOfExtension`; and `detectComponents` now lists the Components whose `languages` fell back to `ts` as `languageFallbacks`.
