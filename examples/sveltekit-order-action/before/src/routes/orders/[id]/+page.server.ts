import { error, redirect } from "@sveltejs/kit"
import { prisma } from "../../../lib/server/db"
import type { Actions, PageServerLoad } from "./$types"

export const load: PageServerLoad = async ({ params, locals }) => {
  if (!locals.user) redirect(303, "/login")
  const order = await prisma.order.findUniqueOrThrow({ where: { id: params.id } })
  return { order }
}

export const actions = {
  cancel: async ({ params, locals }) => {
    if (!locals.user) redirect(303, "/login")
    const order = await prisma.order.findUniqueOrThrow({ where: { id: params.id } })
    if (order.customerId !== locals.user.id) error(403, "Not your order")
    await prisma.order.update({ where: { id: order.id }, data: { status: "cancelled" } })
    return { cancelled: true }
  },
} satisfies Actions
