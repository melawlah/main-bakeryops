import type {
  AssignShiftDTO,
  AvailabilityStatus,
  CreateScheduleDTO,
  CreateShiftTemplateDTO,
  CreateUnavailabilityDTO,
} from '@bakeryops/shared'
import { prisma } from '../../lib/prisma.js'
import { DEFAULT_TIMEZONE, shiftInstants } from '../../lib/shiftTime.js'
import { getMostRecentMonday, getWeekEnd } from '../../lib/week.js'
import { pairClockEvents } from './clock.service.js'
import { whatsappService } from '../whatsapp/index.js'
import { shiftNotificationsService } from './shiftNotifications.service.js'

export class StaffNotFoundError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'StaffNotFoundError'
  }
}

export class StaffValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'StaffValidationError'
  }
}

function addDays(base: Date, n: number): Date {
  const d = new Date(base)
  d.setDate(d.getDate() + n)
  return d
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

function computeDurationHours(startTime: string, endTime: string, crossesMidnight: boolean): number {
  const [sh, sm] = startTime.split(':').map(Number)
  const [eh, em] = endTime.split(':').map(Number)
  const start = sh * 60 + sm
  const end = eh * 60 + em
  const minutes = crossesMidnight || end <= start ? 24 * 60 - start + end : end - start
  return Math.round((minutes / 60) * 100) / 100
}

// --- Team & hours ---

async function getTeam(bakeryId: string) {
  const now = new Date()
  const weekStart = getMostRecentMonday(now)
  const weekEnd = getWeekEnd(weekStart)

  const users = await prisma.user.findMany({
    where: { bakeryId, isActive: true },
    orderBy: { createdAt: 'asc' },
  })

  const events = await prisma.clockEvent.findMany({
    where: { userId: { in: users.map((u) => u.id) }, bakeryId },
    orderBy: { clockedAt: 'asc' },
  })
  const weekEvents = events.filter((e) => e.clockedAt >= weekStart && e.clockedAt < weekEnd)

  return users.map((u) => {
    const userEvents = events.filter((e) => e.userId === u.id)
    const latest = userEvents[userEvents.length - 1]
    const isClockedIn = latest?.type === 'CLOCK_IN'
    const hoursThisWeek =
      Math.round(
        pairClockEvents(
          weekEvents.filter((e) => e.userId === u.id),
          now,
        ).reduce((sum, p) => sum + p.hours, 0) * 100,
      ) / 100
    return {
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      isClockedIn,
      lastClockEvent: latest ?? undefined,
      hoursThisWeek,
    }
  })
}

async function getWeeklyHours(bakeryId: string, weekOf: Date) {
  const now = new Date()
  const weekStart = getMostRecentMonday(weekOf)
  const weekEnd = getWeekEnd(weekStart)

  const users = await prisma.user.findMany({
    where: { bakeryId, isActive: true },
    orderBy: { createdAt: 'asc' },
  })

  const [events, assignments] = await Promise.all([
    prisma.clockEvent.findMany({
      where: { userId: { in: users.map((u) => u.id) }, bakeryId, clockedAt: { gte: weekStart, lt: weekEnd } },
      orderBy: { clockedAt: 'asc' },
    }),
    prisma.staffAssignment.findMany({
      where: { bakeryId, productionDate: { gte: weekStart, lt: weekEnd } },
      include: { shiftTemplate: true },
    }),
  ])

  return users.map((u) => {
    const pairs = pairClockEvents(
      events.filter((e) => e.userId === u.id),
      now,
    )
    const shifts = pairs.map((p) => {
      // Resolve the shift name from an assignment on the same day, if any.
      const match = assignments.find((a) => a.userId === u.id && sameDay(a.productionDate, p.clockIn))
      return {
        date: p.clockIn,
        shiftName: match?.shiftTemplate.name ?? 'Shift',
        hoursWorked: p.hours,
        clockIn: p.clockIn,
        clockOut: p.clockOut ?? undefined,
      }
    })
    const totalHours = Math.round(shifts.reduce((sum, s) => sum + s.hoursWorked, 0) * 100) / 100
    return { userId: u.id, userName: u.name, totalHours, shifts }
  })
}

// --- Schedule ---

// Production-day columns for a schedule. Derived (not persisted): the week's
// ProductionWeek days when a plan exists, else the bakery's standard two
// production nights (Wed + Thu of the week).
async function deriveProductionDates(bakeryId: string, weekStart: Date): Promise<Date[]> {
  const weekEnd = getWeekEnd(weekStart)
  const productionWeek = await prisma.productionWeek.findFirst({
    where: { bakeryId, weekOf: { gte: weekStart, lt: weekEnd } },
    include: { days: { orderBy: { date: 'asc' } } },
  })
  if (productionWeek && productionWeek.days.length > 0) {
    return productionWeek.days.map((d) => d.date)
  }
  return [addDays(weekStart, 2), addDays(weekStart, 3)] // Wed, Thu
}

// Merge the derived production dates with any extra dates the user added to
// the schedule (Schedule.additionalDates), de-duped by calendar day, sorted.
function mergeProductionDates(derived: Date[], additional: Date[]): Date[] {
  const merged = [...derived]
  for (const d of additional) {
    const dd = new Date(d)
    if (!merged.some((m) => sameDay(new Date(m), dd))) merged.push(dd)
  }
  return merged.sort((a, b) => new Date(a).getTime() - new Date(b).getTime())
}

async function getSchedule(bakeryId: string, weekOf: Date) {
  const weekStart = getMostRecentMonday(weekOf)
  const weekEnd = getWeekEnd(weekStart)

  const schedule = await prisma.schedule.findFirst({
    where: { bakeryId, weekOf: { gte: weekStart, lt: weekEnd } },
    include: {
      assignments: { include: { shiftTemplate: true } },
      availabilityRequests: true,
    },
  })
  if (!schedule) return null

  const productionDates = mergeProductionDates(
    await deriveProductionDates(bakeryId, weekStart),
    schedule.additionalDates,
  )
  return { ...schedule, productionDates }
}

async function createSchedule(bakeryId: string, userId: string, data: CreateScheduleDTO) {
  const weekStart = getMostRecentMonday(new Date(data.weekOf))
  const weekEnd = getWeekEnd(weekStart)

  const existing = await prisma.schedule.findFirst({
    where: { bakeryId, weekOf: { gte: weekStart, lt: weekEnd } },
    include: { assignments: { include: { shiftTemplate: true } }, availabilityRequests: true },
  })
  if (existing) {
    const productionDates = mergeProductionDates(
      await deriveProductionDates(bakeryId, weekStart),
      existing.additionalDates,
    )
    return { ...existing, productionDates }
  }

  // No placeholder assignment rows are created — StaffAssignment requires a
  // real user + shift, so the grid renders empty slots (shift templates ×
  // production dates) client-side and rows appear only as staff are assigned.
  const schedule = await prisma.schedule.create({
    data: { bakeryId, weekOf: weekStart, periodType: data.periodType, status: 'DRAFT', createdById: userId },
    include: { assignments: { include: { shiftTemplate: true } }, availabilityRequests: true },
  })
  const productionDates = mergeProductionDates(
    await deriveProductionDates(bakeryId, weekStart),
    schedule.additionalDates,
  )
  return { ...schedule, productionDates }
}

// Add an extra production day to an existing schedule. The new date becomes a
// grid column (empty shift slots render client-side — no placeholder
// StaffAssignment rows). Validated to be within the schedule's week and not
// already present.
async function addScheduleDay(scheduleId: string, bakeryId: string, date: Date) {
  const schedule = await prisma.schedule.findFirst({ where: { id: scheduleId, bakeryId } })
  if (!schedule) throw new StaffNotFoundError(`Schedule ${scheduleId} not found`)

  const weekStart = getMostRecentMonday(schedule.weekOf)
  const day = new Date(date)
  if (Number.isNaN(day.getTime())) throw new StaffValidationError('Invalid date')

  // Must fall within the schedule's Monday–Sunday week.
  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i))
  if (!weekDays.some((d) => sameDay(d, day))) {
    throw new StaffValidationError('Date must be within the schedule week')
  }

  // Not already a production date (derived or previously added).
  const current = mergeProductionDates(await deriveProductionDates(bakeryId, weekStart), schedule.additionalDates)
  if (current.some((d) => sameDay(new Date(d), day))) {
    throw new StaffValidationError('That day is already in the schedule')
  }

  await prisma.schedule.update({ where: { id: scheduleId }, data: { additionalDates: { push: day } } })
  return getSchedule(bakeryId, schedule.weekOf)
}

async function assignShift(scheduleId: string, bakeryId: string, data: AssignShiftDTO) {
  const schedule = await prisma.schedule.findFirst({ where: { id: scheduleId, bakeryId } })
  if (!schedule) throw new StaffNotFoundError(`Schedule ${scheduleId} not found`)

  const shift = await prisma.shiftTemplate.findFirst({ where: { id: data.shiftTemplateId, bakeryId } })
  if (!shift) throw new StaffNotFoundError(`Shift template ${data.shiftTemplateId} not found`)

  // The bakery's timezone is what the template's "HH:MM" means — never the
  // server's. Falls back to the default if a row predates the column.
  const bakery = await prisma.bakery.findUnique({ where: { id: bakeryId }, select: { timezone: true } })
  const timezone = bakery?.timezone ?? DEFAULT_TIMEZONE

  const productionDate = new Date(data.productionDate)
  const { shiftDate, shiftEndDate } = shiftInstants(productionDate, shift, timezone)

  // One assignment per (schedule, shift, production date) — assigning a
  // second person to the same slot replaces the first.
  const existing = await prisma.staffAssignment.findFirst({
    where: { scheduleId, shiftTemplateId: data.shiftTemplateId, productionDate },
  })

  let assignment
  if (existing) {
    // Reassignment — drop the previous person's scheduled reminders first.
    await shiftNotificationsService.cancelForAssignment(existing.id).catch((err) => {
      console.error('[staff] failed to cancel prior shift notifications', err)
    })
    assignment = await prisma.staffAssignment.update({
      where: { id: existing.id },
      data: { userId: data.userId, shiftDate, shiftEndDate, status: 'ASSIGNED' },
      include: { shiftTemplate: true },
    })
  } else {
    assignment = await prisma.staffAssignment.create({
      data: {
        scheduleId,
        userId: data.userId,
        bakeryId,
        shiftTemplateId: data.shiftTemplateId,
        productionDate,
        shiftDate,
        shiftEndDate,
        status: 'ASSIGNED',
      },
      include: { shiftTemplate: true },
    })
  }

  // Schedule the three shift reminders. Best-effort — a Redis/queue failure
  // must never break the assignment itself.
  //
  // Logged either way. Reminders whose time has already passed are skipped by
  // design, so a past-dated shift legitimately produces **zero** jobs — which
  // previously looked identical to a broken queue. Saying which happened is the
  // difference between "nothing to schedule" and "Redis is down".
  try {
    const jobs = await shiftNotificationsService.scheduleForAssignment(assignment.id, bakeryId)
    if (jobs.length === 0) {
      console.warn(
        `[staff] assignment ${assignment.id}: 0 reminders scheduled — all three times are in the past ` +
          `(shift ${assignment.shiftDate.toISOString()} → ${assignment.shiftEndDate.toISOString()})`,
      )
    } else {
      console.log(
        `[staff] assignment ${assignment.id}: scheduled ${jobs.length} reminder(s) — ` +
          jobs.map((j) => `${j.type}@${j.scheduledFor.toISOString()}`).join(', '),
      )
    }
  } catch (err) {
    // The assignment itself already succeeded; surface the reason loudly.
    console.error(`[staff] assignment ${assignment.id}: FAILED to schedule shift notifications`, err)
  }

  return assignment
}

async function removeAssignment(assignmentId: string, bakeryId: string) {
  const existing = await prisma.staffAssignment.findFirst({ where: { id: assignmentId, bakeryId } })
  if (!existing) throw new StaffNotFoundError(`Assignment ${assignmentId} not found`)
  // Cancel any scheduled reminders before deleting the assignment.
  await shiftNotificationsService.cancelForAssignment(assignmentId).catch((err) => {
    console.error('[staff] failed to cancel shift notifications', err)
  })
  await prisma.staffAssignment.delete({ where: { id: assignmentId } })
}

// --- Staff unavailability ---

function getUnavailabilities(bakeryId: string, weekOf: Date) {
  const weekStart = getMostRecentMonday(weekOf)
  const weekEnd = getWeekEnd(weekStart)
  return prisma.staffUnavailability.findMany({
    where: { bakeryId, weekOf: { gte: weekStart, lt: weekEnd } },
  })
}

async function markUnavailable(bakeryId: string, data: CreateUnavailabilityDTO) {
  // Normalize to the week's Monday so the [userId, weekOf] unique key is stable.
  const weekOf = getMostRecentMonday(new Date(data.weekOf))
  return prisma.staffUnavailability.upsert({
    where: { userId_weekOf: { userId: data.userId, weekOf } },
    update: { reason: data.reason, source: data.source ?? 'manual', bakeryId },
    create: {
      bakeryId,
      userId: data.userId,
      weekOf,
      reason: data.reason,
      source: data.source ?? 'manual',
    },
  })
}

async function removeUnavailability(id: string, bakeryId: string) {
  const existing = await prisma.staffUnavailability.findFirst({ where: { id, bakeryId } })
  if (!existing) throw new StaffNotFoundError(`Unavailability ${id} not found`)
  await prisma.staffUnavailability.delete({ where: { id } })
}

async function sendAvailabilityRequests(scheduleId: string, bakeryId: string) {
  const schedule = await prisma.schedule.findFirst({ where: { id: scheduleId, bakeryId } })
  if (!schedule) throw new StaffNotFoundError(`Schedule ${scheduleId} not found`)

  const weekStart = getMostRecentMonday(schedule.weekOf)
  const productionDates = mergeProductionDates(
    await deriveProductionDates(bakeryId, weekStart),
    schedule.additionalDates,
  )
  const staff = await prisma.user.findMany({ where: { bakeryId, isActive: true, role: 'STAFF' } })

  const existing = await prisma.availabilityRequest.findMany({ where: { scheduleId } })
  const existingKey = new Set(existing.map((r) => `${r.userId}|${new Date(r.productionDate).toISOString()}`))

  const toCreate: {
    scheduleId: string
    userId: string
    bakeryId: string
    productionDate: Date
    status: string
    channel: string
  }[] = []
  for (const member of staff) {
    for (const date of productionDates) {
      if (existingKey.has(`${member.id}|${date.toISOString()}`)) continue
      toCreate.push({ scheduleId, userId: member.id, bakeryId, productionDate: date, status: 'PENDING', channel: 'whatsapp' })
    }
  }
  if (toCreate.length > 0) {
    await prisma.availabilityRequest.createMany({ data: toCreate })
  }

  // Send the actual WhatsApp messages. sendMessage no-ops (logs) while
  // credentials are placeholders, and staff without a whatsappNumber are
  // skipped (they respond in-app). Staff YES/NO replies are handled inbound
  // by whatsapp.service.handleStaffAvailabilityResponse.
  let sent = 0
  for (const member of staff) {
    if (!member.whatsappNumber) continue
    for (const date of productionDates) {
      const dateLabel = new Date(date).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })
      const message = `Hi ${member.preferredName ?? member.name}, Wazobia Bakery production is scheduled for ${dateLabel}. Are you available for your shift? Reply YES or NO. — Wazobia Bakery`
      const result = await whatsappService.sendMessage(member.whatsappNumber, message)
      if (result.sent) sent++
    }
  }
  console.log(
    `[staff] availability requests for schedule ${scheduleId}: ${toCreate.length} new, ${sent} WhatsApp messages sent` +
      (whatsappService.whatsappConfigured() ? '' : ' (WhatsApp not configured — messages logged only)'),
  )

  await prisma.schedule.update({ where: { id: scheduleId }, data: { status: 'SENT' } })
  return getSchedule(bakeryId, schedule.weekOf)
}

async function recordAvailabilityResponse(requestId: string, bakeryId: string, response: AvailabilityStatus, notes?: string) {
  const existing = await prisma.availabilityRequest.findFirst({ where: { id: requestId, bakeryId } })
  if (!existing) throw new StaffNotFoundError(`Availability request ${requestId} not found`)
  return prisma.availabilityRequest.update({
    where: { id: requestId },
    data: { status: response, response, respondedAt: new Date(), notes: notes ?? existing.notes },
  })
}

// --- Shift templates ---

function getShiftTemplates(bakeryId: string) {
  return prisma.shiftTemplate.findMany({ where: { bakeryId, isActive: true }, orderBy: { createdAt: 'asc' } })
}

function createShiftTemplate(bakeryId: string, data: CreateShiftTemplateDTO) {
  const crossesMidnight = data.crossesMidnight ?? data.endTime <= data.startTime
  const durationHours = data.durationHours ?? computeDurationHours(data.startTime, data.endTime, crossesMidnight)
  return prisma.shiftTemplate.create({
    data: {
      bakeryId,
      name: data.name,
      startTime: data.startTime,
      endTime: data.endTime,
      crossesMidnight,
      durationHours,
    },
  })
}

async function updateShiftTemplate(id: string, bakeryId: string, data: Partial<CreateShiftTemplateDTO>) {
  const existing = await prisma.shiftTemplate.findFirst({ where: { id, bakeryId } })
  if (!existing) throw new StaffNotFoundError(`Shift template ${id} not found`)

  const startTime = data.startTime ?? existing.startTime
  const endTime = data.endTime ?? existing.endTime
  const crossesMidnight = data.crossesMidnight ?? (endTime <= startTime)
  const durationHours = data.durationHours ?? computeDurationHours(startTime, endTime, crossesMidnight)

  return prisma.shiftTemplate.update({
    where: { id },
    data: {
      ...(data.name !== undefined ? { name: data.name } : {}),
      startTime,
      endTime,
      crossesMidnight,
      durationHours,
    },
  })
}

async function archiveShiftTemplate(id: string, bakeryId: string) {
  const existing = await prisma.shiftTemplate.findFirst({ where: { id, bakeryId } })
  if (!existing) throw new StaffNotFoundError(`Shift template ${id} not found`)
  return prisma.shiftTemplate.update({ where: { id }, data: { isActive: false } })
}

export const staffService = {
  getTeam,
  getWeeklyHours,
  getSchedule,
  createSchedule,
  addScheduleDay,
  assignShift,
  removeAssignment,
  sendAvailabilityRequests,
  recordAvailabilityResponse,
  getUnavailabilities,
  markUnavailable,
  removeUnavailability,
  getShiftTemplates,
  createShiftTemplate,
  updateShiftTemplate,
  archiveShiftTemplate,
  computeDurationHours,
}
