import { PrismaClient } from "@prisma/client"

const prisma = new PrismaClient()

export function findInvoice(id: string) {
  return prisma.invoice.findUnique({ where: { id }, include: { lines: true } })
}

export function markViewed(id: string) {
  return prisma.invoice.update({ where: { id }, data: { viewedAt: new Date() } })
}

export function findSession(token: string) {
  return prisma.session.findUnique({ where: { token }, include: { user: true } })
}
