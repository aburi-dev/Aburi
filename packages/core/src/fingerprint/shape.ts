import type { ShapeMember } from "@aburi/types"
import { compareShapeMembers } from "../order"
import { hashCanonicalObject } from "./hash"
import { normalizeFingerprintString } from "./string"

/**
 * The members a language plugin described, as a Document holds them: each string collapsed,
 * trimmed and in NFC, a member left blank dropped, sorted by name and then text.
 */
export function normalizeShape(members: readonly ShapeMember[]): ShapeMember[] {
  const out: ShapeMember[] = []
  for (const member of members) {
    const name = normalizeFingerprintString(member.name)
    const text = normalizeFingerprintString(member.text)
    if (name.length > 0 && text.length > 0) out.push({ name, text })
  }
  return out.sort(compareShapeMembers)
}

/** Hashes the members as given: `normalizeShape` is what puts them in the form the hash reads. */
export function shapeFingerprint(members: readonly ShapeMember[]): string {
  return hashCanonicalObject(members)
}
