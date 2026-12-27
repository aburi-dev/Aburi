import {
  type ClassifiedFile,
  calledNode,
  callsRunBy,
  isStringValue,
  loadedModule,
  oncePerModule,
  type SyntaxNode,
  unwrapValue,
  writtenChildren,
} from "@aburi/core"
import {
  type Binding,
  bindingsIn,
  bindingsNestedIn,
  bindsFunction,
  textPieces,
} from "@aburi/javascript-support"
import { type KoaNames, koaNamesOf } from "./library"
import type { WrittenPath } from "./paths"
import {
  type Chain,
  type HeldKind,
  type NameScope,
  type Reference,
  readChain,
  referenceTo,
} from "./registrations"

/** A chain a statement makes on a name. */
export interface NamedChain {
  readonly on: string
  readonly chain: Chain
  /** Whether a statement of a condition, a loop or another block within makes it. */
  readonly isNested: boolean
}

/** What the statements of a module or a function's body bind, and what they call on it. */
export class BlockScope implements NameScope {
  /** The chains its statements make on the names it or the scope around it binds. */
  readonly chains: readonly NamedChain[]
  /** The calls its statements make that register nothing. */
  readonly otherCalls: readonly SyntaxNode[]
  /** What its statements call with each app and router, by the name it is handed over by. */
  readonly handedTo: ReadonlyMap<string, readonly Reference[]>
  readonly #bindings: ReadonlyMap<string, Binding>
  /** The names its statements' own blocks bind, and those more than one of them does. */
  readonly #nested = new Set<string>()
  readonly #boundAnew = new Set<string>()
  readonly #kinds = new Map<string, HeldKind | null>()
  readonly #texts = new Map<string, string | null>()
  readonly #around: NameScope | null

  constructor(
    block: SyntaxNode,
    readonly names: KoaNames,
    around: NameScope | null = null,
  ) {
    this.#around = around
    const bindings = new Map(bindingsIn(block).map((binding) => [binding.name, binding]))
    for (const binding of bindingsNestedIn(block)) {
      if (bindings.has(binding.name)) this.#boundAnew.add(binding.name)
      else {
        this.#nested.add(binding.name)
        bindings.set(binding.name, binding)
      }
    }
    this.#bindings = bindings
    const chains: NamedChain[] = []
    const otherCalls: SyntaxNode[] = []
    for (const statement of STATEMENT_LISTS.has(block.type) ? writtenChildren(block) : [block]) {
      const isNested = !STATEMENTS.has(statement.type) && statement !== block
      for (const call of callsRunBy(statement)) {
        const chain = readChain(call, this)
        if (chain?.start.kind === "named" && registersAny(chain)) {
          chains.push({ on: this.namedFor(chain.start.name), chain, isNested })
        } else {
          otherCalls.push(call)
        }
      }
    }
    const calls = [...this.#bindings.values()].flatMap(({ value }) =>
      value?.type === "call_expression" ? [value] : [],
    )
    const handedTo = new Map<string, Reference[]>()
    for (const [name, to] of [...otherCalls, ...calls].flatMap((call) => this.#handedBy(call))) {
      handedTo.set(name, [...(handedTo.get(name) ?? []), to])
    }
    this.chains = chains
    this.otherCalls = otherCalls
    this.handedTo = handedTo
  }

  /** The app or the router a name is bound to, made where it is bound. */
  holderOf(name: string): Chain | null {
    const value = this.#bindings.get(name)?.value ?? null
    const chain = value === null ? null : readChain(value, this)
    return chain?.start.kind === "made" && chain.gives === "holder" ? chain : null
  }

  /** The names it binds to an app or a router it makes. */
  holders(): string[] {
    return [...this.#bindings.keys()].filter((name) => this.holderOf(name) !== null)
  }

  /** Those of them that a condition's, a loop's or another block within makes. */
  nestedHolders(): string[] {
    return this.holders().filter((name) => this.#nested.has(name))
  }

  /** The prefix a router the block makes serves its routes under; undefined for none. */
  prefixOf(name: string): WrittenPath | undefined {
    const chain = this.holderOf(name)
    if (chain?.start.kind !== "made") return undefined
    // Which of the routers of one name a statement registers on is its own block's to say.
    if (this.#boundAnew.has(name)) return null
    // Setting a prefix takes the one before it away.
    const set = this.chains.flatMap((each) =>
      each.on === name && each.chain.prefix !== undefined ? [each.chain.prefix] : [],
    )
    const last = set.at(-1)
    if (last !== undefined) return last
    return chain.prefix === undefined ? chain.start.prefix : chain.prefix
  }

  /** The name an alias stands for. */
  namedFor(name: string): string {
    const seen = new Set<string>()
    let current = name
    for (;;) {
      const binding = this.#bindings.get(current)
      if (binding === undefined) return this.#around?.namedFor(current) ?? current
      if (binding.value?.type !== "identifier" || seen.has(current)) return current
      seen.add(current)
      current = binding.value.text
    }
  }

  binds(name: string): boolean {
    return this.#bindings.has(name)
  }

  heldBy(written: string): HeldKind | null {
    const name = this.namedFor(written)
    const known = this.#kinds.get(name)
    if (known !== undefined) return known
    // What a name holds may be read off its own value: `const app = wrap(app)`.
    this.#kinds.set(name, null)
    const binding = this.#bindings.get(name)
    const kind =
      binding === undefined ? (this.#around?.heldBy(name) ?? null) : this.#kindOf(binding)
    this.#kinds.set(name, kind)
    return kind
  }

  valueOf(written: string): SyntaxNode | null | undefined {
    const name = this.namedFor(written)
    const binding = this.#bindings.get(name)
    if (binding === undefined) return this.#around?.valueOf(name)
    const { declaration, value } = binding
    return value ?? (declaration.type === "variable_declarator" ? null : declaration)
  }

  textOf(written: string): string | null {
    const name = this.namedFor(written)
    const known = this.#texts.get(name)
    if (known !== undefined) return known
    this.#texts.set(name, null)
    const binding = this.#bindings.get(name)
    const text =
      binding === undefined ? (this.#around?.textOf(name) ?? null) : this.#textIn(binding)
    this.#texts.set(name, text)
    return text
  }

  #textIn({ value, isConstant }: Binding): string | null {
    if (value === null || !isConstant || !isStringValue(value)) return null
    const pieces = textPieces(value, (name) => this.textOf(name))
    return pieces.includes(null) ? null : pieces.join("")
  }

  #kindOf(binding: Binding): HeldKind | null {
    if (bindsFunction(binding)) return "function"
    return binding.value === null ? "other" : this.holds(binding.value)
  }

  /** What a value that is no function is; null where the module does not say. */
  holds(value: SyntaxNode): HeldKind | null {
    if (isStringValue(value)) return "text"
    if (loadedModule(value) !== null) return null
    const chain = readChain(value, this)
    if (chain?.gives === "middleware") return "middleware"
    if (chain?.gives === "holder") {
      const { start } = chain
      return start.kind === "made" ? start.holds : this.heldBy(start.name)
    }
    if (value.type !== "call_expression") return UNREAD_VALUES.has(value.type) ? null : "other"
    const callee = calledNode(value)
    const role = callee === null ? null : this.names.roleOf(callee)
    return role === "compose" || role === "combine" || role === "mount" ? "middleware" : null
  }

  /** The apps and routers a call that registers on neither is handed, and what is called. */
  #handedBy(call: SyntaxNode): (readonly [string, Reference])[] {
    const callee = calledNode(call)
    if (callee === null || this.names.roleOf(callee) !== null) return []
    const to = referenceTo(unwrapValue(callee), this)
    if (to === null) return []
    const handed = writtenChildren(call.childForFieldName("arguments")).flatMap(namesHandedBy)
    return handed.flatMap((written) => {
      const name = this.namedFor(written)
      const held = this.heldBy(name)
      return held === "app" || held === "router" ? [[name, to] as const] : []
    })
  }
}

/** The names an argument hands over: itself, or those an object of it holds. */
function namesHandedBy(argument: SyntaxNode): string[] {
  const given = unwrapValue(argument)
  if (given.type === "identifier") return [given.text]
  if (given.type !== "object") return []
  return writtenChildren(given).flatMap((entry) => {
    if (entry.type === "shorthand_property_identifier") return [entry.text]
    const value = entry.type === "pair" ? entry.childForFieldName("value") : null
    const held = value === null ? null : unwrapValue(value)
    return held?.type === "identifier" ? [held.text] : []
  })
}

const STATEMENT_LISTS: ReadonlySet<string> = new Set(["program", "statement_block"])
const STATEMENTS: ReadonlySet<string> = new Set(["expression_statement", "return_statement"])

function registersAny({ registrations, prefix }: Chain): boolean {
  return registrations.length > 0 || prefix !== undefined
}

// What each gives is another module's to say, or the moment's.
const UNREAD_VALUES: ReadonlySet<string> = new Set([
  "await_expression",
  "member_expression",
  "subscript_expression",
  "ternary_expression",
])

/** What the module a Symbol is written in binds. */
export const koaModuleOf: (ctx: ClassifiedFile, node: SyntaxNode) => BlockScope = oncePerModule(
  (ctx, program) => new BlockScope(program, koaNamesOf(ctx)),
)
