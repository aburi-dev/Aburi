import {
  headMayBeImported,
  importedReceiverOf,
  type NonEmptySegments,
  type PackagePath,
  type PluginInputOrigin,
  packagePathOf,
  packagePathOfReference,
} from "@aburi/plugin-registry/plugin-input"
import type { CallArguments, CallCandidate, CallSiteRef, ClassifyContext } from "@aburi/types"

/** A call of the source, with what the plugin's readers place it by. */
export interface SourceCall {
  readonly call: CallCandidate
  readonly segments: NonEmptySegments
  readonly ctx: ClassifyContext
  readonly origin: PluginInputOrigin
}

/** What a call goes through where another call made it: `api` beside `const api = ofetch.create()`. */
export interface MadeClient {
  /** The call that made it, as the module writes its callee. */
  readonly written: string
  /** What that callee is of the package it is imported from, `null` where no import binds it. */
  readonly maker: PackagePath | null
  /** What that call was handed, where the scan says. */
  readonly args: CallArguments | undefined
  /** The members the call at hand reads off the client, none where it calls the client itself. */
  readonly members: readonly string[]
}

/** What a call goes through where the type it is declared with places it. */
export interface TypedClient {
  readonly type: PackagePath
  /** The members the call at hand reads off the client, none where it calls the client itself. */
  readonly members: readonly string[]
}

/** How many of a target's segments name what its members are read off: a name, or `this.x`. */
export function rootLength([head]: NonEmptySegments): number {
  return head === "this" ? 2 : 1
}

/**
 * The client by its declared type, in the file or in the module it is imported from: what
 * `isolatedDeclarations` asks of an exported one.
 */
export function typedClientOf({ call, segments, ctx, origin }: SourceCall): TypedClient | null {
  const { imports } = ctx.file
  if (headMayBeImported(call)) {
    const imported = importedReceiverOf(imports, segments, origin)
    if (imported?.value.type !== undefined) {
      return { type: packagePathOfReference(imported.value.type), members: imported.members }
    }
  }
  const declared = declaredClientOf(call, segments)
  if (declared === null) return null
  const type = packagePathOf(imports, declared.type, origin)
  return type === null ? null : { type, members: declared.members }
}

function declaredClientOf(
  { calleeType, receiverType, receiverRootType }: CallCandidate,
  segments: NonEmptySegments,
): { readonly type: string; readonly members: readonly string[] } | null {
  if (calleeType !== undefined) return { type: calleeType, members: [] }
  if (receiverType !== undefined) return { type: receiverType, members: segments.slice(-1) }
  if (receiverRootType === undefined) return null
  return { type: receiverRootType, members: segments.slice(rootLength(segments)) }
}

export function madeClientOf(source: SourceCall): MadeClient | null {
  const { call, segments, ctx, origin } = source
  const { imports } = ctx.file
  if (headMayBeImported(call)) {
    const imported = importedReceiverOf(imports, segments, origin)
    if (imported !== null) {
      const { value, members } = imported
      if (value.call === undefined) return null
      const maker = packagePathOfReference(value.call)
      return { written: value.call.written, maker, args: value.args, members }
    }
  }
  const making = makingCallOf(source)
  if (making === null) return null
  const { made, members } = making
  const { target: written, args } = made
  return { written, maker: packagePathOf(imports, written, origin), args, members }
}

/** A call of the file that made what another goes through, and the members that one reads off it. */
export interface MakingCall {
  readonly made: CallSiteRef
  readonly members: readonly string[]
}

export function makingCallOf({
  call,
  segments,
}: Pick<SourceCall, "call" | "segments">): MakingCall | null {
  const members = segments.slice(rootLength(segments))
  const made = [call.calleeCall, call.receiverCall][members.length] ?? call.receiverRootCall
  return made === undefined ? null : { made, members }
}
