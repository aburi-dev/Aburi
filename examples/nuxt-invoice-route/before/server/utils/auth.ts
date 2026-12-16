import { prisma } from "./db"

export const requireUser = defineEventHandler(async (event) => {
  const token = getCookie(event, "session")
  const session = token ? await prisma.session.findUnique({ where: { token }, include: { user: true } }) : null
  if (!session) throw createError({ statusCode: 401, statusMessage: "Sign in first" })
  event.context.user = session.user
})

export const requireBillingAdmin = defineEventHandler(async (event) => {
  const membership = await prisma.membership.findFirst({
    where: { userId: event.context.user.id, team: "billing", role: "admin" },
  })
  if (!membership) throw createError({ statusCode: 403, statusMessage: "Billing admins only" })
})
