---
"@aburi/mcp": minor
---

The server keeps ten scans instead of every one it made. Each question that names no scan makes a new one, an IR and its pages, and they stayed on disk until the connection closed, so a long session filled the temporary directory in proportion to its questions. The least recently used scan goes first, and among them one a question made for itself before one a call asked for or named, so the scan taken before an edit is still there to `diff` against. A call naming a removed scan is told it was removed and which the server holds, and no id is given twice.
