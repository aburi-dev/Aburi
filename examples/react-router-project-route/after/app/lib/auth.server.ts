import { redirect, type MiddlewareFunction } from "react-router"
import { findMembership, findSession } from "./projects.server"

export const requireMember: MiddlewareFunction<Response> = async ({ request, params }, next) => {
  const token = new URL(request.url).searchParams.get("session") ?? ""
  const session = await findSession(token)
  if (session === null) throw redirect("/login")
  const membership = await findMembership(session.userId, params.projectId ?? "")
  if (membership === null) throw redirect("/")
  return next()
}
