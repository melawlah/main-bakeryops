import { shiftNotificationQueue } from '../../lib/queues.js'
import { redis } from '../../lib/redis.js'
import { prisma } from '../../lib/prisma.js'

// Three notifications per assignment: 30 min before start (shift_reminder),
// 15 min before end (clockout_reminder), and at shift end (checklist_reminder).
// Each is a delayed BullMQ job whose bullJobId is tracked in a
// ShiftNotificationJob row so it can be cancelled if the assignment is removed.
const BACKOFF = { attempts: 3, backoff: { type: 'exponential' as const, delay: 5000 } }

// Belt and braces on top of the producer connection's `enableOfflineQueue: false`
// (lib/redis.ts). Scheduling is best-effort and must NEVER hold up the HTTP
// response for an assignment — in production a buffered Redis command hung the
// assign request forever, leaving the UI stuck on "Assigning…" while the row sat
// committed in the database. A rejected promise is recoverable; a pending one
// that never settles is not, so every Redis touch here is bounded in time.
const REDIS_OP_TIMEOUT_MS = 5000

function withTimeout<T>(operation: Promise<T>, label: string): Promise<T> {
  return Promise.race([
    operation,
    new Promise<never>((_, reject) =>
      setTimeout(
        () => reject(new Error(`${label} timed out after ${REDIS_OP_TIMEOUT_MS}ms — is Redis reachable?`)),
        REDIS_OP_TIMEOUT_MS,
      ).unref(),
    ),
  ])
}

async function scheduleForAssignment(assignmentId: string, bakeryId: string) {
  console.log(`[ShiftNotifications] Scheduling for assignment ${assignmentId}`)

  // Fail immediately when Redis is known to be down, rather than paying the
  // full withTimeout budget per job. `enableOfflineQueue: false` alone doesn't
  // achieve this: BullMQ's `add()` first awaits `waitUntilReady()`, which blocks
  // on the connection rather than dispatching a command, so the offline-queue
  // setting never gets a say. Checking the socket state up front turns a
  // multi-second stall on every assignment into an instant, logged skip.
  if (redis.status !== 'ready') {
    throw new Error(
      `Redis is ${redis.status} — cannot schedule reminders for assignment ${assignmentId}. ` +
        `Check REDIS_URL and that the Redis service is linked (see /health).`,
    )
  }
  const assignment = await prisma.staffAssignment.findUnique({
    where: { id: assignmentId },
    include: { shiftTemplate: true },
  })
  if (!assignment) throw new Error('Assignment not found')

  const user = await prisma.user.findUnique({ where: { id: assignment.userId } })
  if (!user) throw new Error('User not found')

  const shiftStart = assignment.shiftDate
  const shiftEnd = assignment.shiftEndDate

  const reminderTime = new Date(shiftStart.getTime() - 30 * 60 * 1000) // 30 min before start
  const clockoutTime = new Date(shiftEnd.getTime() - 15 * 60 * 1000) // 15 min before end
  const checklistTime = new Date(shiftEnd.getTime()) // at shift end

  const now = new Date()
  const jobData = {
    assignmentId,
    userId: user.id,
    bakeryId,
    shiftName: assignment.shiftTemplate.name,
    shiftStart: assignment.shiftTemplate.startTime,
    shiftEnd: assignment.shiftTemplate.endTime,
    staffName: user.preferredName ?? user.name.split(' ')[0],
    staffWhatsApp: user.whatsappNumber ?? undefined,
    productionDate: shiftStart.toLocaleDateString('en-CA', { weekday: 'long', month: 'short', day: 'numeric' }),
  }

  const plan: Array<{ type: 'shift_reminder' | 'clockout_reminder' | 'checklist_reminder'; when: Date }> = [
    { type: 'shift_reminder', when: reminderTime },
    { type: 'clockout_reminder', when: clockoutTime },
    { type: 'checklist_reminder', when: checklistTime },
  ]

  const scheduledJobs = []
  for (const { type, when } of plan) {
    if (when <= now) continue // don't schedule notifications in the past
    const delay = when.getTime() - now.getTime()
    const bullJob = await withTimeout(
      shiftNotificationQueue.add(type, { ...jobData, type }, { delay, ...BACKOFF }),
      `enqueue ${type} for assignment ${assignmentId}`,
    )
    const dbJob = await prisma.shiftNotificationJob.create({
      data: {
        assignmentId,
        bakeryId,
        userId: user.id,
        type,
        scheduledFor: when,
        bullJobId: bullJob.id,
        status: 'scheduled',
      },
    })
    scheduledJobs.push(dbJob)
  }
  return scheduledJobs
}

async function cancelForAssignment(assignmentId: string) {
  const jobs = await prisma.shiftNotificationJob.findMany({ where: { assignmentId, status: 'scheduled' } })

  // Removing the queued jobs is best-effort; marking the rows cancelled is not.
  // Each removal is isolated and bounded so one bad job can't abort the loop,
  // and a down Redis is skipped outright rather than burning the timeout per
  // job — previously any of those threw straight past the updateMany below,
  // leaving rows stuck at 'scheduled' for an assignment that no longer exists.
  if (redis.status === 'ready') {
    for (const job of jobs) {
      if (!job.bullJobId) continue
      try {
        const bullJob = await withTimeout(
          shiftNotificationQueue.getJob(job.bullJobId),
          `lookup job ${job.bullJobId}`,
        )
        if (bullJob) await withTimeout(bullJob.remove(), `remove job ${job.bullJobId}`)
      } catch (err) {
        console.error(`[ShiftNotifications] could not remove queued job ${job.bullJobId}:`, err)
      }
    }
  } else if (jobs.length > 0) {
    console.warn(
      `[ShiftNotifications] Redis is ${redis.status} — marking ${jobs.length} job(s) cancelled in the database, ` +
        `but the queued BullMQ jobs could not be removed and may still fire.`,
    )
  }

  await prisma.shiftNotificationJob.updateMany({
    where: { assignmentId, status: 'scheduled' },
    data: { status: 'cancelled' },
  })
}

function getJobsForAssignment(assignmentId: string) {
  return prisma.shiftNotificationJob.findMany({ where: { assignmentId }, orderBy: { scheduledFor: 'asc' } })
}

export const shiftNotificationsService = {
  scheduleForAssignment,
  cancelForAssignment,
  getJobsForAssignment,
}
