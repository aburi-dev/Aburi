import {
  type Ahead,
  aheadBy,
  annotationOf,
  argumentOf,
  argumentsOf,
  type CallArguments,
  canonicalText,
  dottedName,
  entriesOf,
  heldBy,
  importedName,
  joinAhead,
  NOTHING_AHEAD,
  type Node,
  namedAhead,
  type PythonFile,
  parametersOf,
  referredName,
} from "@aburi/python-support"
import { writtenChildren } from "@aburi/tree-sitter-support"

/** What a `dependencies=` runs ahead of the routes it is written for. */
export function listedDependencies(args: CallArguments, file: PythonFile): Ahead {
  const listed = argumentOf(args, "dependencies")
  if (listed === null) return NOTHING_AHEAD
  const entries = entriesOf(listed, file)
  if (entries === null) return namedAhead(listed)
  return joinAhead(entries.map((entry) => dependencyIn(entry, null, file) ?? namedAhead(entry)))
}

/** What a path operation's parameters ask for: `Depends(…)` as a default or in an `Annotated`. */
export function parameterDependencies(definition: Node, file: PythonFile): Ahead {
  return joinAhead(
    parametersOf(definition).flatMap((parameter) => {
      const annotation = annotationOf(parameter)
      const asked = parameter.childForFieldName("value")
      const byDefault = asked === null ? null : dependencyIn(asked, annotation, file)
      const found =
        byDefault ?? (annotation === null ? null : annotatedDependency(annotation, file))
      return found === null ? [] : [found]
    }),
  )
}

const ALIASES_FOLLOWED = 4

/** The dependency an `Annotated[T, Depends(…)]` holds, or an alias of one, in the file or imported. */
function annotatedDependency(
  annotation: Node,
  file: PythonFile,
  follow: number = ALIASES_FOLLOWED,
): Ahead | null {
  const name = dottedName(annotation)
  if (name !== null) {
    const held = follow === 0 ? null : heldBy(name, file)
    if (held === null) return null
    const found = annotatedDependency(held.value, held.file, follow - 1)
    // What the alias's module calls is no name of the file that asks through it.
    return found === null || held.file === file ? found : { names: found.names, calls: [] }
  }
  const [type, ...metadata] = annotatedParts(annotation)
  if (type === undefined) return null
  for (const written of metadata) {
    const found = dependencyIn(written, type, file)
    if (found !== null) return found
  }
  return null
}

/** The type and the metadata of an `Annotated[…]`, which the grammar reads as a type or a subscript. */
function annotatedParts(annotation: Node): Node[] {
  const [generic, ...arguments_] = writtenChildren(annotation)
  if (generic === undefined || lastName(generic) !== "Annotated") return []
  if (annotation.type === "subscript") return arguments_
  if (annotation.type !== "generic_type") return []
  return arguments_
    .flatMap(writtenChildren)
    .flatMap((parameter) => (parameter.type === "type" ? writtenChildren(parameter) : [parameter]))
}

function lastName(node: Node): string | undefined {
  return dottedName(node)?.split(".").at(-1)
}

/** What `Depends(…)` or `Security(…)` asks for, `annotated` standing for one that is handed nothing. */
function dependencyIn(value: Node, annotated: Node | null, file: PythonFile): Ahead | null {
  if (value.type !== "call") return null
  const written = referredName(value)
  const called = written === null ? null : (importedName(file.imports, written) ?? written)
  const kind = called?.split(".").at(-1)
  if (kind !== "Depends" && kind !== "Security") return null
  const args = argumentsOf(value)
  const asked = argumentOf(args, "dependency", 0) ?? annotated
  if (asked === null) return namedAhead(value)
  const ahead = aheadBy([asked])
  // The scopes a `Security` asks for are part of what guards the route.
  return kind === "Security" && args.keywords.has("scopes")
    ? { ...ahead, names: [canonicalText(value)] }
    : ahead
}
