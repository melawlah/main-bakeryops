import type { CreateClientDTO, UpdateClientDTO } from '@bakeryops/shared'
import { prisma } from '../../lib/prisma.js'

export class ClientNotFoundError extends Error {
  constructor(id: string) {
    super(`Client ${id} not found`)
    this.name = 'ClientNotFoundError'
  }
}

function getAll(bakeryId: string, includeInactive = false) {
  return prisma.client.findMany({
    where: { bakeryId, ...(includeInactive ? {} : { isActive: true }) },
    orderBy: { name: 'asc' },
  })
}

function getById(id: string, bakeryId: string) {
  return prisma.client.findFirst({ where: { id, bakeryId } })
}

function create(data: CreateClientDTO) {
  return prisma.client.create({
    data: {
      bakeryId: data.bakeryId,
      name: data.name,
      channel: data.channel,
      orderFrequency: data.orderFrequency,
      phone: data.phone,
      email: data.email,
      whatsappNumber: data.whatsappNumber,
      notes: data.notes,
      address: data.address,
      city: data.city,
      deliveryNotes: data.deliveryNotes,
      isActive: data.isActive,
    },
  })
}

async function update(id: string, bakeryId: string, data: UpdateClientDTO) {
  const existing = await prisma.client.findFirst({ where: { id, bakeryId } })
  if (!existing) {
    throw new ClientNotFoundError(id)
  }

  return prisma.client.update({
    where: { id },
    data: {
      ...(data.name !== undefined ? { name: data.name } : {}),
      ...(data.channel !== undefined ? { channel: data.channel } : {}),
      ...(data.orderFrequency !== undefined ? { orderFrequency: data.orderFrequency } : {}),
      ...(data.phone !== undefined ? { phone: data.phone } : {}),
      ...(data.email !== undefined ? { email: data.email } : {}),
      ...(data.whatsappNumber !== undefined ? { whatsappNumber: data.whatsappNumber } : {}),
      ...(data.notes !== undefined ? { notes: data.notes } : {}),
      ...(data.address !== undefined ? { address: data.address } : {}),
      ...(data.city !== undefined ? { city: data.city } : {}),
      ...(data.deliveryNotes !== undefined ? { deliveryNotes: data.deliveryNotes } : {}),
      ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
    },
  })
}

async function deactivate(id: string, bakeryId: string) {
  const existing = await prisma.client.findFirst({ where: { id, bakeryId } })
  if (!existing) {
    throw new ClientNotFoundError(id)
  }

  return prisma.client.update({
    where: { id },
    data: { isActive: false },
  })
}

export const clientsService = {
  getAll,
  getById,
  create,
  update,
  deactivate,
}
