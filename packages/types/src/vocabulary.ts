export const COMPUTED_TARGET_SEGMENT = "<computed>"

export const UNNAMED_DECORATOR = "<expression>"

export const ABSTRACT_DECLARATION_DERIVED_BY = "abstract-declaration"

/** A member read as a value and run by the read: a getter, a setter. */
export const ACCESSOR_DERIVED_BY = "accessor-declaration"

export const AMBIENT_DECLARATION_DERIVED_BY = "ambient-declaration"

/** The kind of a declaration folded into a Symbol of another kind: a type beside a function of its name. */
export const MERGED_KIND_DERIVED_BY_PREFIX = "merged-kind:"

export const EXPORT_KEYWORD_DERIVED_BY = "export-keyword"

export const EXPORT_DEFAULT_DERIVED_BY = "export-default"

export const EXPORT_ASSIGNMENT_DERIVED_BY = "export-assignment"

export const EXPORT_CLAUSE_DERIVED_BY_PREFIX = "export-clause:"

/** A value an assignment gives a member: `res.send = function () {…}`, `exports.f = () => {…}`. */
export const ASSIGNED_MEMBER_DERIVED_BY = "assigned-member"

/** A function an object literal a binding holds has as a member, written in it or assigned to it. */
export const OBJECT_METHOD_DERIVED_BY = "object-method"

export const CALL_ARGUMENT_FUNCTION_DERIVED_BY = "call-argument-function"

export const FIELD_ASSIGNED_FUNCTION_DERIVED_BY = "field-assigned-function"

export const INVOKED_FUNCTION_DERIVED_BY = "invoked-function"
