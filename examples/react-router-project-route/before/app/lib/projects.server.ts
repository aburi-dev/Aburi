import { PrismaClient } from "@prisma/client"

const prisma = new PrismaClient()

export function findProject(id: string) {
  return prisma.project.findUniqueOrThrow({ where: { id } })
}

export function renameProject(id: string, name: string) {
  return prisma.project.update({ where: { id }, data: { name } })
}

export function findSession(token: string) {
  return prisma.session.findUnique({ where: { token } })
}

export function findMembership(userId: string, projectId: string) {
  return prisma.membership.findFirst({ where: { userId, projectId } })
}
