export interface Token {
  readonly text: string
  /** A space before this token is left out. */
  readonly hugsPrevious: boolean
  /** A space before the next token is left out. */
  readonly hugsNext: boolean
  /** A name, a literal or a closing bracket: a `(` or `[` after it applies to it. */
  readonly endsOperand: boolean
}

/** A name, a literal or any other text read as one operand. */
export function operandToken(text: string): Token {
  return { text, hugsPrevious: false, hugsNext: false, endsOperand: true }
}

/** Tokens written on one line, one space between two but where either hugs the other. */
export class TokenWriter {
  #text = ""
  #last: Token | null = null
  readonly #budget: number

  /** `budget` is the UTF-16 length past which the writer reads as full. */
  constructor(budget: number) {
    this.#budget = budget
  }

  get full(): boolean {
    return this.#text.length >= this.#budget
  }

  get text(): string {
    return this.#text
  }

  push(token: Token): void {
    if (token.text.length === 0) return
    const last = this.#last
    if (last !== null && !hugs(last, token)) this.#text += " "
    this.#text += token.text
    this.#last = token
  }
}

function hugs(before: Token, after: Token): boolean {
  if (before.hugsNext || after.hugsPrevious) return true
  return (after.text === "(" || after.text === "[") && before.endsOperand
}
