---
"@aburi/markdown-projection": patch
---

`workspace.md` no longer writes a Component dependency's endpoint into the Mermaid graph as it is. An endpoint can be any text in an IR a scan did not write, so one holding a newline and a fence closed the block and wrote Markdown of its own, and a space broke the graph. An edge is now drawn only between two endpoints of a Component id's shape; every other edge is in the list below the graph.
