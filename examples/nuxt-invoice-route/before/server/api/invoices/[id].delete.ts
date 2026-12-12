import { requireBillingAdmin, requireUser } from "../../utils/auth"
import { prisma } from "../../utils/db"

export default defineEventHandler({
  onRequest: [requireUser, requireBillingAdmin],
  handler: async (event) => {
    const id = getRouterParam(event, "id")
    await prisma.invoice.delete({ where: { id } })
    return { deleted: id }
  },
})
