import type { CreateSOPDTO } from '@bakeryops/shared'
import { prisma } from '../../lib/prisma.js'

export class SOPNotFoundError extends Error {
  constructor(id: string) {
    super(`SOP ${id} not found`)
    this.name = 'SOPNotFoundError'
  }
}

// Returns a flat, ordered list of active SOPs (order asc, then creation).
// The frontend groups by category; keeping the wire shape flat matches the
// shared SOP[] type and avoids a bespoke grouped response type.
function getAll(bakeryId: string) {
  return prisma.sOP.findMany({
    where: { bakeryId, isActive: true },
    orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
  })
}

function getById(id: string, bakeryId: string) {
  return prisma.sOP.findFirst({ where: { id, bakeryId } })
}

async function create(bakeryId: string, userId: string, data: CreateSOPDTO) {
  // Default new SOPs to the end of the list when no order is given.
  let order = data.order
  if (order === undefined) {
    const last = await prisma.sOP.findFirst({ where: { bakeryId, isActive: true }, orderBy: { order: 'desc' } })
    order = (last?.order ?? 0) + 1
  }
  return prisma.sOP.create({
    data: {
      bakeryId,
      createdById: userId,
      title: data.title,
      category: data.category,
      content: data.content,
      order,
    },
  })
}

async function update(id: string, bakeryId: string, data: Partial<CreateSOPDTO>) {
  const existing = await prisma.sOP.findFirst({ where: { id, bakeryId } })
  if (!existing) throw new SOPNotFoundError(id)
  return prisma.sOP.update({
    where: { id },
    data: {
      ...(data.title !== undefined ? { title: data.title } : {}),
      ...(data.category !== undefined ? { category: data.category } : {}),
      ...(data.content !== undefined ? { content: data.content } : {}),
      ...(data.order !== undefined ? { order: data.order } : {}),
    },
  })
}

async function archive(id: string, bakeryId: string) {
  const existing = await prisma.sOP.findFirst({ where: { id, bakeryId } })
  if (!existing) throw new SOPNotFoundError(id)
  return prisma.sOP.update({ where: { id }, data: { isActive: false } })
}

// Bulk reorder — sets `order` to the index of each id in the given array,
// scoped to the bakery, in one transaction.
async function reorder(bakeryId: string, sopIds: string[]) {
  await prisma.$transaction(
    sopIds.map((id, index) =>
      prisma.sOP.updateMany({ where: { id, bakeryId }, data: { order: index + 1 } }),
    ),
  )
  return getAll(bakeryId)
}

export const sopService = {
  getAll,
  getById,
  create,
  update,
  archive,
  reorder,
}
