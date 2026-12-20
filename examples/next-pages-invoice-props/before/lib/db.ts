import { PrismaClient } from "@prisma/client"

const prisma = new PrismaClient()

export function findInvoice(id: string, customerId: string) {
  return prisma.invoice.findFirst({ where: { id, customerId }, include: { lines: true } })
}

export function findSession(token: string) {
  return prisma.session.findUnique({ where: { token }, include: { user: true } })
}
