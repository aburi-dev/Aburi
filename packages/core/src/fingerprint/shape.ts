import type { ShapeMember } from "@aburi/types"
import { compareShapeMembers } from "../order"
import { hashCanonicalObject } from "./hash"
import { normalizeFingerprintString } from "./string"

export function normalizeShape(members: readonly ShapeMember[]): ShapeMember[] {
  const out: ShapeMember[] = []
  for (const member of members) {
    const name = normalizeFingerprintString(member.name)
    const text = normalizeFingerprintString(member.text)
    if (name.length > 0 && text.length > 0) out.push({ name, text })
  }
  return out.sort(compareShapeMembers)
}

export function shapeFingerprint(members: readonly ShapeMember[]): string {
  return hashCanonicalObject(normalizeShape(members))
}
