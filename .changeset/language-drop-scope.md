---
"@aburi/core": minor
"@aburi/cli": patch
"@aburi/types": patch
---

A language plugin's `fileDropPatterns` now drop only the files of the extensions it claims. They were added to the walk's drop globs for every language, so loading `@aburi/lang-go`, whose patterns name every directory starting with `_` or `.` and every `testdata` directory, silently left `__tests__/`, `__mocks__/`, Next.js's `app/_components/`, Python's `_private/` packages and `.storybook/` out of the scan, with no warning, and calls into them unresolved. Go files there are still dropped; every other language's files are scanned again, and a stored IR of such a workspace reports them as added. Component detection's language census drops the same files. A directory only a language's patterns name is now listed, since other files in it are read, so one that cannot be listed ends the run as any other does.

`@aburi/core` exports `languageFileDrops` (each language's patterns with its extensions), which replaces `languageFileDropPatterns`, and `languageDropMatcher`. `DiscoverOptions` and `WorkspaceFilterOptions` take them as `languageDrops` in place of `langDropPatterns`, and `DetectComponentsOptions` gains `languageDrops`; a caller that put the patterns in `ignore` still drops every language's files with them. `@aburi/types` documents `fileDropPatterns` as dropping the plugin's own files alone.
