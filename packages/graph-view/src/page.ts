import { GRAPH_VIEWER_SCRIPT } from "./paths"

const ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
}

/** What marks a page as one Aburi wrote, so that a run replaces no directory it did not write. */
const GENERATOR = '<meta name="generator" content="aburi">'

/** Whether `html`, the opening of a view's page, is a page Aburi wrote. */
export function isGraphPage(html: string): boolean {
  return html.includes(GENERATOR)
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => ESCAPES[character] ?? character)
}

/**
 * The page the view opens on. It holds no data: the viewer's script loads the workspace's document,
 * and every other document when a view needs it.
 */
export function pageOf(title: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${GENERATOR}
<title>${escapeHtml(title)} · Aburi graph</title>
<style>${STYLE}</style>
</head>
<body>
<header>
  <a class="brand" href="#/">Aburi</a>
  <span class="title">${escapeHtml(title)}</span>
  <nav id="nav"></nav>
  <div class="search">
    <input id="search" type="search" placeholder="Find a Symbol" autocomplete="off" spellcheck="false" aria-label="Find a Symbol">
    <ol id="results" hidden></ol>
  </div>
</header>
<main id="view"><p class="note">Loading…</p></main>
<footer id="footer"></footer>
<noscript>The graph view needs JavaScript.</noscript>
<script src="${GRAPH_VIEWER_SCRIPT}" onerror="document.getElementById('view').textContent = '${GRAPH_VIEWER_SCRIPT} could not be loaded.'"></script>
</body>
</html>
`
}

const STYLE = `
:root {
  color-scheme: light dark;
  --bg: #ffffff; --fg: #1f2328; --muted: #59636e; --line: #d1d9e0; --panel: #f6f8fa;
  --accent: #0969da; --edge: #8c959f;
  --added: #1a7f37; --removed: #cf222e; --changed: #9a6700; --moved: #0969da;
  --moved-changed: #8250df; --dropped-toggled: #6e7781; --unknown: #bc4c00;
  --chip: #eaeef2;
  font: 14px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0d1117; --fg: #e6edf3; --muted: #9198a1; --line: #30363d; --panel: #151b23;
    --accent: #4493f8; --edge: #6e7681;
    --added: #3fb950; --removed: #f85149; --changed: #d29922; --moved: #4493f8;
    --moved-changed: #ab7df8; --dropped-toggled: #9198a1; --unknown: #db6d28;
    --chip: #212830;
  }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); }
a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; }
code, pre, .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px; }
header { display: flex; align-items: center; gap: 16px; padding: 10px 20px; border-bottom: 1px solid var(--line); background: var(--panel); position: sticky; top: 0; z-index: 2; }
.brand { font-weight: 700; color: var(--fg); }
.title { color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
nav { display: flex; gap: 12px; }
nav a[aria-current="page"] { font-weight: 600; color: var(--fg); }
.search { margin-left: auto; position: relative; width: min(420px, 40vw); }
.search input { width: 100%; padding: 6px 10px; border: 1px solid var(--line); border-radius: 6px; background: var(--bg); color: var(--fg); }
.search ol { position: absolute; right: 0; left: 0; margin: 4px 0 0; padding: 4px 0; list-style: none; max-height: 60vh; overflow: auto; background: var(--bg); border: 1px solid var(--line); border-radius: 6px; box-shadow: 0 8px 24px rgb(0 0 0 / 0.15); }
.search li a { display: block; padding: 4px 10px; color: var(--fg); overflow-wrap: anywhere; }
.search li a .mono { color: var(--muted); }
.search li[aria-selected="true"] a { background: var(--chip); }
main { padding: 20px; max-width: 1400px; margin: 0 auto; }
footer { padding: 12px 20px 24px; color: var(--muted); font-size: 12px; text-align: center; }
h1 { font-size: 20px; margin: 0 0 4px; }
h2 { font-size: 15px; margin: 24px 0 8px; }
.note, .meta { color: var(--muted); }
.chips { display: inline-flex; flex-wrap: wrap; gap: 4px; }
.chip { display: inline-block; padding: 0 6px; border-radius: 10px; background: var(--chip); font-size: 12px; white-space: nowrap; }
.status { display: inline-block; padding: 0 6px; border-radius: 10px; font-size: 12px; color: #fff; white-space: nowrap; }
.status-added { background: var(--added); } .status-removed { background: var(--removed); }
.status-changed { background: var(--changed); } .status-moved { background: var(--moved); }
.status-moved\\+changed { background: var(--moved-changed); }
.status-dropped-toggled { background: var(--dropped-toggled); } .status-unknown { background: var(--unknown); }
table { border-collapse: collapse; width: 100%; }
th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--line); vertical-align: top; }
th { font-weight: 600; color: var(--muted); font-size: 12px; }
.graph { border: 1px solid var(--line); border-radius: 8px; background: var(--panel); overflow: auto; max-height: 70vh; }
.graph svg { display: block; }
.graph .node rect { fill: var(--bg); stroke: var(--line); stroke-width: 1.5; }
.graph .node:hover rect, .graph .node:focus rect { stroke: var(--accent); }
.graph .node.changed rect { stroke: var(--changed); stroke-width: 2.5; }
.graph .node text { fill: var(--fg); font-size: 13px; }
.graph .node .sub { fill: var(--muted); font-size: 11px; }
.graph .node .effects { fill: var(--accent); font-size: 11px; }
.graph .edge { fill: none; stroke: var(--edge); stroke-width: 1.25; }
.graph .edge.lit { stroke: var(--accent); stroke-width: 2.5; }
.graph .node text.name { font-weight: 600; }
.graph.fit svg { width: 100%; height: auto; }
.graph .arrow { fill: var(--edge); }
.graph a { cursor: pointer; outline: none; }
.columns { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 24px; }
ul.tree a, ul.plain a, h1 { overflow-wrap: anywhere; }
@media (max-width: 900px) { .columns { grid-template-columns: 1fr; } }
ul.tree, ul.tree ul { list-style: none; margin: 0; padding-left: 18px; }
ul.tree { padding-left: 0; }
ul.tree li { margin: 2px 0; }
.toggle { display: inline-block; width: 16px; border: 0; padding: 0; background: none; color: var(--muted); cursor: pointer; font: inherit; }
.toggle:disabled { cursor: default; visibility: hidden; }
.line { color: var(--muted); }
pre.diff { background: var(--panel); border: 1px solid var(--line); border-radius: 6px; padding: 8px 10px; overflow: auto; margin: 6px 0; }
pre.diff .add { color: var(--added); } pre.diff .del { color: var(--removed); }
.dropped { opacity: 0.6; }
.kind { color: var(--muted); font-size: 12px; }
.file-group { margin: 12px 0; }
.file-group h3 { font-size: 13px; margin: 0 0 4px; font-weight: 600; }
.counts { display: flex; gap: 12px; flex-wrap: wrap; margin: 8px 0 16px; }
.slice { border: 1px solid var(--line); border-radius: 8px; padding: 8px 12px; margin: 8px 0; }
.slice h3 { font-size: 13px; margin: 0 0 4px; }
.slice.target { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
ul.plain { list-style: none; margin: 0; padding: 0; }
ul.plain li { margin: 3px 0; }
.number { text-align: right; font-variant-numeric: tabular-nums; }
button.more { padding: 1px 8px; border: 1px solid var(--line); border-radius: 6px; background: var(--panel); color: var(--fg); cursor: pointer; font: inherit; font-size: 12px; }
button.more[aria-pressed="true"], button.more[aria-expanded="true"] { border-color: var(--accent); }
.error { color: var(--removed); }
label.filter { display: inline-block; margin: 0 0 8px; color: var(--muted); }
tr.trace > td { background: var(--panel); }
.change p { margin: 4px 0; }
.file-group summary { cursor: pointer; }
.file-group ul { margin: 4px 0 8px 18px; }
`
