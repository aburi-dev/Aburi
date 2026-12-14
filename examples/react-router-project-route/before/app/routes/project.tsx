import { requireMember } from "../lib/auth.server"
import { findProject, renameProject } from "../lib/projects.server"
import type { Route } from "./+types/project"

export const middleware: Route.MiddlewareFunction[] = [requireMember]

export async function loader({ params }: Route.LoaderArgs) {
  return { project: await findProject(params.projectId) }
}

export async function action({ params, request }: Route.ActionArgs) {
  const form = await request.formData()
  await renameProject(params.projectId, String(form.get("name")))
  return { ok: true }
}

export default function Project({ loaderData }: Route.ComponentProps) {
  return (
    <form method="post">
      <input name="name" defaultValue={loaderData.project.name} />
      <button type="submit">Rename</button>
    </form>
  )
}
