import { shiftNotificationQueue } from '../../lib/queues.js'
import { prisma } from '../../lib/prisma.js'

// Three notifications per assignment: 30 min before start (shift_reminder),
// 15 min before end (clockout_reminder), and at shift end (checklist_reminder).
// Each is a delayed BullMQ job whose bullJobId is tracked in a
// ShiftNotificationJob row so it can be cancelled if the assignment is removed.
const BACKOFF = { attempts: 3, backoff: { type: 'exponential' as const, delay: 5000 } }

async function scheduleForAssignment(assignmentId: string, bakeryId: string) {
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
    const bullJob = await shiftNotificationQueue.add(type, { ...jobData, type }, { delay, ...BACKOFF })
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
  for (const job of jobs) {
    if (job.bullJobId) {
      const bullJob = await shiftNotificationQueue.getJob(job.bullJobId)
      if (bullJob) await bullJob.remove().catch(() => {})
    }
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
