import type { ClockEventDTO } from '@bakeryops/shared'
import { prisma } from '../../lib/prisma.js'
import { getMostRecentMonday, getWeekEnd } from '../../lib/week.js'

export class ClockError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ClockError'
  }
}

// Haversine — great-circle distance between two lat/lng points, in metres.
export function calculateDistance(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000 // Earth radius in metres
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2)
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  return R * c
}

function bakeryCoords(): { lat: number; lng: number; radius: number } | null {
  const lat = Number(process.env.BAKERY_LAT)
  const lng = Number(process.env.BAKERY_LNG)
  const radius = Number(process.env.BAKERY_RADIUS_METRES) || 200
  // Only usable once Funmilola fills in real coordinates — an empty env var
  // parses to NaN, in which case range checks are skipped (clock-in still works).
  if (!process.env.BAKERY_LAT || !process.env.BAKERY_LNG || Number.isNaN(lat) || Number.isNaN(lng)) {
    return null
  }
  return { lat, lng, radius }
}

export function rangeThresholdMetres(): number {
  return Number(process.env.BAKERY_RADIUS_METRES) || 200
}

interface ClockPair {
  clockIn: Date
  clockOut: Date | null
  hours: number
}

// Pair CLOCK_IN → next CLOCK_OUT over a time-ordered event list. An open
// CLOCK_IN (no following CLOCK_OUT) is returned with clockOut null and hours
// accrued up to `now`. Overnight is handled naturally because clockedAt is a
// full timestamp — the difference already spans the date boundary.
export function pairClockEvents(
  events: { type: string; clockedAt: Date }[],
  now: Date = new Date(),
): ClockPair[] {
  const sorted = [...events].sort((a, b) => a.clockedAt.getTime() - b.clockedAt.getTime())
  const pairs: ClockPair[] = []
  let openIn: Date | null = null
  for (const e of sorted) {
    if (e.type === 'CLOCK_IN') {
      openIn = e.clockedAt
    } else if (e.type === 'CLOCK_OUT' && openIn) {
      pairs.push({ clockIn: openIn, clockOut: e.clockedAt, hours: hoursBetween(openIn, e.clockedAt) })
      openIn = null
    }
  }
  if (openIn) {
    pairs.push({ clockIn: openIn, clockOut: null, hours: hoursBetween(openIn, now) })
  }
  return pairs
}

function hoursBetween(start: Date, end: Date): number {
  let diff = (end.getTime() - start.getTime()) / (1000 * 60 * 60)
  // Guard against a same-clock reversal (shouldn't happen with real
  // timestamps, but keeps overnight math safe): treat a negative span as
  // crossing midnight of the same clock-face.
  if (diff < 0) diff += 24
  return Math.round(diff * 100) / 100
}

async function latestEvent(userId: string, bakeryId: string) {
  return prisma.clockEvent.findFirst({
    where: { userId, bakeryId },
    orderBy: { clockedAt: 'desc' },
  })
}

async function clockIn(userId: string, bakeryId: string, data: ClockEventDTO) {
  const latest = await latestEvent(userId, bakeryId)
  if (latest && latest.type === 'CLOCK_IN') {
    throw new ClockError('You are already clocked in')
  }

  let distanceFromBakery: number | null = null
  let isWithinRange: boolean | null = null
  const coords = bakeryCoords()
  if (typeof data.latitude === 'number' && typeof data.longitude === 'number' && coords) {
    distanceFromBakery = Math.round(calculateDistance(data.latitude, data.longitude, coords.lat, coords.lng))
    isWithinRange = distanceFromBakery <= coords.radius
  }

  const event = await prisma.clockEvent.create({
    data: {
      userId,
      bakeryId,
      type: 'CLOCK_IN',
      latitude: data.latitude ?? null,
      longitude: data.longitude ?? null,
      distanceFromBakery,
      isWithinRange,
      assignmentId: data.assignmentId ?? null,
      notes: data.notes ?? null,
    },
  })

  return { ...event, rangeThresholdMetres: rangeThresholdMetres() }
}

async function clockOut(userId: string, bakeryId: string, data: ClockEventDTO) {
  const latest = await latestEvent(userId, bakeryId)
  if (!latest || latest.type !== 'CLOCK_IN') {
    throw new ClockError('You are not currently clocked in')
  }

  let distanceFromBakery: number | null = null
  let isWithinRange: boolean | null = null
  const coords = bakeryCoords()
  if (typeof data.latitude === 'number' && typeof data.longitude === 'number' && coords) {
    distanceFromBakery = Math.round(calculateDistance(data.latitude, data.longitude, coords.lat, coords.lng))
    isWithinRange = distanceFromBakery <= coords.radius
  }

  const event = await prisma.clockEvent.create({
    data: {
      userId,
      bakeryId,
      type: 'CLOCK_OUT',
      latitude: data.latitude ?? null,
      longitude: data.longitude ?? null,
      distanceFromBakery,
      isWithinRange,
      assignmentId: data.assignmentId ?? null,
      notes: data.notes ?? null,
    },
  })

  const hoursWorked = hoursBetween(latest.clockedAt, event.clockedAt)
  return { ...event, hoursWorked, rangeThresholdMetres: rangeThresholdMetres() }
}

// Owner/admin closes out a shift someone forgot to clock out of. The recorded
// time is the one supplied (when they actually left), NOT `now()` — the whole
// point is that the real departure is in the past. Who did it is written into
// `notes`, since there is no dedicated actor column on ClockEvent.
async function manualClockOut(
  bakeryId: string,
  userId: string,
  clockOutTime: Date,
  performedById: string,
) {
  const latest = await latestEvent(userId, bakeryId)
  if (!latest || latest.type !== 'CLOCK_IN') {
    throw new ClockError('That staff member is not currently clocked in')
  }
  // A clock-out before the clock-in would produce negative hours.
  if (clockOutTime.getTime() <= latest.clockedAt.getTime()) {
    throw new ClockError('Clock-out time must be after the clock-in time')
  }
  if (clockOutTime.getTime() > Date.now() + 60 * 1000) {
    throw new ClockError('Clock-out time cannot be in the future')
  }

  const performer = await prisma.user.findUnique({
    where: { id: performedById },
    select: { name: true },
  })

  const event = await prisma.clockEvent.create({
    data: {
      userId,
      bakeryId,
      type: 'CLOCK_OUT',
      // No geolocation: the manager wasn't necessarily where the staff member
      // was, so recording their position would be misleading.
      latitude: null,
      longitude: null,
      distanceFromBakery: null,
      isWithinRange: null,
      assignmentId: latest.assignmentId ?? null,
      clockedAt: clockOutTime,
      notes: `Manual clock-out by ${performer?.name ?? performedById}`,
    },
  })

  // hoursBetween works off full timestamps, so an overnight shift spanning
  // midnight is handled by the dates themselves — no time-of-day arithmetic.
  const hoursWorked = hoursBetween(latest.clockedAt, event.clockedAt)
  return { ...event, hoursWorked }
}

async function getCurrentStatus(userId: string, bakeryId: string) {
  const now = new Date()
  const startOfDay = new Date(now)
  startOfDay.setHours(0, 0, 0, 0)

  const [latest, todayEvents] = await Promise.all([
    latestEvent(userId, bakeryId),
    prisma.clockEvent.findMany({
      where: { userId, bakeryId, clockedAt: { gte: startOfDay } },
      orderBy: { clockedAt: 'asc' },
    }),
  ])

  const isClockedIn = latest?.type === 'CLOCK_IN'
  const hoursWorkedToday = pairClockEvents(todayEvents, now).reduce((sum, p) => sum + p.hours, 0)

  return {
    isClockedIn,
    clockedInAt: isClockedIn ? latest!.clockedAt : undefined,
    hoursWorkedToday: Math.round(hoursWorkedToday * 100) / 100,
  }
}

async function getClockHistory(userId: string, bakeryId: string, weekOf: Date) {
  const weekStart = getMostRecentMonday(weekOf)
  const weekEnd = getWeekEnd(weekStart)
  return prisma.clockEvent.findMany({
    where: { userId, bakeryId, clockedAt: { gte: weekStart, lt: weekEnd } },
    orderBy: { clockedAt: 'asc' },
  })
}

export const clockService = {
  clockIn,
  clockOut,
  manualClockOut,
  getCurrentStatus,
  getClockHistory,
}
