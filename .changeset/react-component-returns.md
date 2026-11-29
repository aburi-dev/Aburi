---
"@aburi/framework-react": minor
---

A capitalised function is a `framework:react:component` only when its own returns hand back what
React renders: an element or a fragment, an array of them, `children` or `props.children`, a
`createElement` / `cloneElement` / `createPortal` call through React or ReactDOM, or what a
function hands back that the body calls or hands to `.map` / `.flatMap` / `useMemo`, read through
conditionals, `&&` / `||` / `??` and the names the function and those around it bind. JSX
elsewhere in the body no longer makes one, so `Format(v)` returning a string,
`renderToStaticMarkup(<p />)` and a `GET` returning `new ImageResponse(<div />)` have no role, nor
do `document.createElement("div")` and `node.children`. `hasJsxReturn` takes the file's imports
as a second argument, and it and `returnsJsx` read the returned values the same way.
