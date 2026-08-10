import { Router, type NextFunction, type Request, type Response } from 'express'
import type { AvailabilityStatus, SchedulePeriod } from '@bakeryops/shared'
import { requireRole } from '../auth/auth.middleware.js'
import { ClockError, clockService } from './clock.service.js'
import { StaffNotFoundError, StaffValidationError, staffService } from './staff.service.js'
import { shiftNotificationsService } from './shiftNotifications.service.js'

const requireManager = requireRole('OWNER', 'ADMIN')

interface FieldError {
  field: string
  message: string
}

function parseWeekOf(value: unknown): Date | null {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) return null
  return new Date(value)
}

export const staffRouter = Router()

// --- Team & hours ---
// Team roster is owner/admin-only (it exposes every member).
staffRouter.get('/team', requireManager, async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await staffService.getTeam(req.user!.bakeryId))
  } catch (err) {
    next(err)
  }
})

// Weekly hours: owners/admins see the whole team; staff see only their own row.
staffRouter.get('/hours', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const weekOf = parseWeekOf(req.query.weekOf)
    if (!weekOf) return res.status(400).json({ errors: [{ field: 'weekOf', message: 'Must be a valid ISO date' }] })
    const hours = await staffService.getWeeklyHours(req.user!.bakeryId, weekOf)
    const isManager = req.user!.role === 'OWNER' || req.user!.role === 'ADMIN'
    res.json(isManager ? hours : hours.filter((h) => h.userId === req.user!.userId))
  } catch (err) {
    next(err)
  }
})

// --- Schedule ---
staffRouter.get('/schedule', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const weekOf = parseWeekOf(req.query.weekOf)
    if (!weekOf) return res.status(400).json({ errors: [{ field: 'weekOf', message: 'Must be a valid ISO date' }] })
    res.json(await staffService.getSchedule(req.user!.bakeryId, weekOf))
  } catch (err) {
    next(err)
  }
})

staffRouter.post('/schedule', requireManager, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>
    const weekOf = parseWeekOf(b.weekOf)
    if (!weekOf) return res.status(400).json({ errors: [{ field: 'weekOf', message: 'Must be a valid ISO date' }] })
    const periodType = (typeof b.periodType === 'string' ? b.periodType : 'weekly') as SchedulePeriod
    const productionDates = Array.isArray(b.productionDates)
      ? (b.productionDates as unknown[]).filter((d): d is string => typeof d === 'string').map((d) => new Date(d))
      : []
    const schedule = await staffService.createSchedule(req.user!.bakeryId, req.user!.userId, {
      weekOf,
      periodType,
      productionDates,
    })
    res.status(201).json(schedule)
  } catch (err) {
    next(err)
  }
})

staffRouter.post('/schedule/:id/assign', requireManager, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const errors: FieldError[] = []
    const b = (req.body ?? {}) as Record<string, unknown>
    if (typeof b.userId !== 'string' || !b.userId) errors.push({ field: 'userId', message: 'Required' })
    if (typeof b.shiftTemplateId !== 'string' || !b.shiftTemplateId)
      errors.push({ field: 'shiftTemplateId', message: 'Required' })
    if (typeof b.productionDate !== 'string' || Number.isNaN(Date.parse(b.productionDate)))
      errors.push({ field: 'productionDate', message: 'Must be a valid ISO date' })
    if (errors.length > 0) return res.status(400).json({ errors })

    const assignment = await staffService.assignShift(req.params.id, req.user!.bakeryId, {
      userId: b.userId as string,
      shiftTemplateId: b.shiftTemplateId as string,
      productionDate: new Date(b.productionDate as string),
    })
    res.status(201).json(assignment)
  } catch (err) {
    if (err instanceof StaffNotFoundError) return res.status(404).json({ error: err.message })
    next(err)
  }
})

// POST /api/staff/schedule/:id/days — add an extra production day (column).
staffRouter.post('/schedule/:id/days', requireManager, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>
    if (typeof b.date !== 'string' || Number.isNaN(Date.parse(b.date))) {
      return res.status(400).json({ errors: [{ field: 'date', message: 'Must be a valid ISO date' }] })
    }
    // Parse as local midnight so calendar-day comparisons aren't shifted by TZ.
    const schedule = await staffService.addScheduleDay(req.params.id, req.user!.bakeryId, new Date(`${b.date}T00:00:00`))
    res.status(201).json(schedule)
  } catch (err) {
    if (err instanceof StaffNotFoundError) return res.status(404).json({ error: err.message })
    if (err instanceof StaffValidationError) return res.status(400).json({ error: err.message })
    next(err)
  }
})

staffRouter.delete('/assignments/:id', requireManager, async (req: Request, res: Response, next: NextFunction) => {
  try {
    await staffService.removeAssignment(req.params.id, req.user!.bakeryId)
    res.status(204).send()
  } catch (err) {
    if (err instanceof StaffNotFoundError) return res.status(404).json({ error: err.message })
    next(err)
  }
})

staffRouter.post('/schedule/:id/send-availability', requireManager, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const schedule = await staffService.sendAvailabilityRequests(req.params.id, req.user!.bakeryId)
    res.json(schedule)
  } catch (err) {
    if (err instanceof StaffNotFoundError) return res.status(404).json({ error: err.message })
    next(err)
  }
})

// --- Staff unavailability ---
staffRouter.get('/unavailability', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const weekOf = parseWeekOf(req.query.weekOf)
    if (!weekOf) return res.status(400).json({ errors: [{ field: 'weekOf', message: 'Must be a valid ISO date' }] })
    res.json(await staffService.getUnavailabilities(req.user!.bakeryId, weekOf))
  } catch (err) {
    next(err)
  }
})

staffRouter.post('/unavailability', requireManager, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>
    const errors: FieldError[] = []
    if (typeof b.userId !== 'string' || !b.userId) errors.push({ field: 'userId', message: 'Required' })
    if (typeof b.weekOf !== 'string' || Number.isNaN(Date.parse(b.weekOf)))
      errors.push({ field: 'weekOf', message: 'Must be a valid ISO date' })
    if (errors.length > 0) return res.status(400).json({ errors })
    res.status(201).json(
      await staffService.markUnavailable(req.user!.bakeryId, {
        userId: b.userId as string,
        weekOf: new Date(b.weekOf as string),
        reason: typeof b.reason === 'string' ? b.reason : undefined,
        source: b.source === 'whatsapp' ? 'whatsapp' : 'manual',
      }),
    )
  } catch (err) {
    next(err)
  }
})

staffRouter.delete('/unavailability/:id', requireManager, async (req: Request, res: Response, next: NextFunction) => {
  try {
    await staffService.removeUnavailability(req.params.id, req.user!.bakeryId)
    res.status(204).send()
  } catch (err) {
    if (err instanceof StaffNotFoundError) return res.status(404).json({ error: err.message })
    next(err)
  }
})

// GET /api/staff/assignments/:id/notifications — scheduled shift reminders.
staffRouter.get('/assignments/:id/notifications', async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await shiftNotificationsService.getJobsForAssignment(req.params.id))
  } catch (err) {
    next(err)
  }
})

const AVAILABILITY_STATUSES: AvailabilityStatus[] = ['PENDING', 'AVAILABLE', 'UNAVAILABLE']
staffRouter.patch('/availability/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>
    if (typeof b.response !== 'string' || !AVAILABILITY_STATUSES.includes(b.response as AvailabilityStatus)) {
      return res.status(400).json({ errors: [{ field: 'response', message: `Must be one of: ${AVAILABILITY_STATUSES.join(', ')}` }] })
    }
    if (b.notes !== undefined && typeof b.notes !== 'string') {
      return res.status(400).json({ errors: [{ field: 'notes', message: 'Must be a string when provided' }] })
    }
    const updated = await staffService.recordAvailabilityResponse(
      req.params.id,
      req.user!.bakeryId,
      b.response as AvailabilityStatus,
      b.notes as string | undefined,
    )
    res.json(updated)
  } catch (err) {
    if (err instanceof StaffNotFoundError) return res.status(404).json({ error: err.message })
    next(err)
  }
})

// --- Clock in/out (open to all authenticated users) ---
staffRouter.post('/clock', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>
    if (b.type !== 'CLOCK_IN' && b.type !== 'CLOCK_OUT') {
      return res.status(400).json({ errors: [{ field: 'type', message: "Must be 'CLOCK_IN' or 'CLOCK_OUT'" }] })
    }
    if (b.latitude !== undefined && typeof b.latitude !== 'number') {
      return res.status(400).json({ errors: [{ field: 'latitude', message: 'Must be a number when provided' }] })
    }
    if (b.longitude !== undefined && typeof b.longitude !== 'number') {
      return res.status(400).json({ errors: [{ field: 'longitude', message: 'Must be a number when provided' }] })
    }
    const data = {
      type: b.type as 'CLOCK_IN' | 'CLOCK_OUT',
      latitude: b.latitude as number | undefined,
      longitude: b.longitude as number | undefined,
      assignmentId: b.assignmentId as string | undefined,
      notes: b.notes as string | undefined,
    }
    const result =
      data.type === 'CLOCK_IN'
        ? await clockService.clockIn(req.user!.userId, req.user!.bakeryId, data)
        : await clockService.clockOut(req.user!.userId, req.user!.bakeryId, data)
    res.status(201).json(result)
  } catch (err) {
    if (err instanceof ClockError) return res.status(409).json({ error: err.message })
    next(err)
  }
})

// POST /api/staff/clock/manual-out — owner/admin closes a shift someone forgot
// to clock out of, at the time they actually left.
staffRouter.post('/clock/manual-out', requireManager, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>
    const errors: FieldError[] = []
    if (typeof b.userId !== 'string' || !b.userId) errors.push({ field: 'userId', message: 'Required' })
    if (typeof b.clockOutTime !== 'string' || Number.isNaN(Date.parse(b.clockOutTime))) {
      errors.push({ field: 'clockOutTime', message: 'Must be a valid ISO date' })
    }
    if (errors.length > 0) return res.status(400).json({ errors })

    const result = await clockService.manualClockOut(
      req.user!.bakeryId,
      b.userId as string,
      new Date(b.clockOutTime as string),
      req.user!.userId,
    )
    res.status(201).json(result)
  } catch (err) {
    if (err instanceof ClockError) return res.status(409).json({ error: err.message })
    next(err)
  }
})

staffRouter.get('/clock/status', async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await clockService.getCurrentStatus(req.user!.userId, req.user!.bakeryId))
  } catch (err) {
    next(err)
  }
})

staffRouter.get('/clock/history', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const weekOf = parseWeekOf(req.query.weekOf) ?? new Date()
    res.json(await clockService.getClockHistory(req.user!.userId, req.user!.bakeryId, weekOf))
  } catch (err) {
    next(err)
  }
})

// --- Shift templates ---
staffRouter.get('/shifts', async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await staffService.getShiftTemplates(req.user!.bakeryId))
  } catch (err) {
    next(err)
  }
})

function validateShiftBody(b: Record<string, unknown>, partial: boolean): FieldError[] {
  const errors: FieldError[] = []
  const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/
  if (!partial || b.name !== undefined) {
    if (typeof b.name !== 'string' || b.name.trim().length === 0) errors.push({ field: 'name', message: 'Required' })
  }
  if (!partial || b.startTime !== undefined) {
    if (typeof b.startTime !== 'string' || !timeRe.test(b.startTime))
      errors.push({ field: 'startTime', message: 'Must be HH:MM (24h)' })
  }
  if (!partial || b.endTime !== undefined) {
    if (typeof b.endTime !== 'string' || !timeRe.test(b.endTime))
      errors.push({ field: 'endTime', message: 'Must be HH:MM (24h)' })
  }
  if (b.crossesMidnight !== undefined && typeof b.crossesMidnight !== 'boolean')
    errors.push({ field: 'crossesMidnight', message: 'Must be a boolean when provided' })
  if (b.durationHours !== undefined && (typeof b.durationHours !== 'number' || b.durationHours <= 0))
    errors.push({ field: 'durationHours', message: 'Must be a positive number when provided' })
  return errors
}

staffRouter.post('/shifts', requireManager, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>
    const errors = validateShiftBody(b, false)
    if (errors.length > 0) return res.status(400).json({ errors })
    const shift = await staffService.createShiftTemplate(req.user!.bakeryId, {
      name: (b.name as string).trim(),
      startTime: b.startTime as string,
      endTime: b.endTime as string,
      crossesMidnight: b.crossesMidnight as boolean | undefined,
      durationHours: b.durationHours as number | undefined,
    })
    res.status(201).json(shift)
  } catch (err) {
    next(err)
  }
})

staffRouter.patch('/shifts/:id', requireManager, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>
    const errors = validateShiftBody(b, true)
    if (errors.length > 0) return res.status(400).json({ errors })
    const shift = await staffService.updateShiftTemplate(req.params.id, req.user!.bakeryId, {
      name: typeof b.name === 'string' ? b.name.trim() : undefined,
      startTime: b.startTime as string | undefined,
      endTime: b.endTime as string | undefined,
      crossesMidnight: b.crossesMidnight as boolean | undefined,
      durationHours: b.durationHours as number | undefined,
    })
    res.json(shift)
  } catch (err) {
    if (err instanceof StaffNotFoundError) return res.status(404).json({ error: err.message })
    if (err instanceof StaffValidationError) return res.status(400).json({ error: err.message })
    next(err)
  }
})

staffRouter.delete('/shifts/:id', requireManager, async (req: Request, res: Response, next: NextFunction) => {
  try {
    await staffService.archiveShiftTemplate(req.params.id, req.user!.bakeryId)
    res.status(204).send()
  } catch (err) {
    if (err instanceof StaffNotFoundError) return res.status(404).json({ error: err.message })
    next(err)
  }
})
