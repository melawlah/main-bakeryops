import { useCallback, useEffect, useMemo, useState } from 'react'
import { Calendar, Check, ChevronDown, ChevronLeft, ChevronRight, Plus, X } from 'lucide-react'
import type {
  Schedule,
  SchedulePeriod,
  ShiftNotificationJob,
  ShiftTemplate,
  StaffAssignment,
  StaffUnavailability,
  TeamMemberWithClock,
} from '@bakeryops/shared'
import { useAuth } from '../../context/AuthContext'
import { apiClient } from '../../lib/api'
import { addWeeks, formatWeekRange, getMostRecentMonday } from '../../utils/week'
import { formatTime12h } from '../../utils/shift'

const PERIODS: { value: SchedulePeriod; label: string; weeks: number }[] = [
  { value: 'weekly', label: 'Weekly', weeks: 1 },
  { value: 'biweekly', label: '2 weeks', weeks: 2 },
  { value: 'monthly', label: 'Monthly', weeks: 4 },
]

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

function dayHeading(date: Date): string {
  return date.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })
}

// ✓ available (green), ✗ unavailable (red), ? pending/unknown (golden).
function availabilityMark(status: string | undefined): { mark: string; className: string } {
  if (status === 'AVAILABLE') return { mark: '✓', className: 'text-green-600' }
  if (status === 'UNAVAILABLE') return { mark: '✗', className: 'text-brick-oven' }
  return { mark: '?', className: 'text-golden-crust' }
}

function ScheduleTab({ onToast }: { onToast: (m: string) => void }) {
  const { isAdmin } = useAuth()
  const [period, setPeriod] = useState<SchedulePeriod>('weekly')
  const [weekStart, setWeekStart] = useState<Date>(() => getMostRecentMonday())
  const [schedule, setSchedule] = useState<Schedule | null>(null)
  const [shifts, setShifts] = useState<ShiftTemplate[]>([])
  const [team, setTeam] = useState<TeamMemberWithClock[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [openCell, setOpenCell] = useState<string | null>(null)
  const [dayIdx, setDayIdx] = useState(0)
  const [creating, setCreating] = useState(false)
  const [showAddDay, setShowAddDay] = useState(false)
  const [newDayDate, setNewDayDate] = useState('')
  const [addingDay, setAddingDay] = useState(false)
  const [unavail, setUnavail] = useState<StaffUnavailability[]>([])
  const [notifCounts, setNotifCounts] = useState<Record<string, number>>({})
  // Key of the slot whose assign/remove request is in flight, so the slot can
  // show progress and reject double-taps.
  const [pendingCell, setPendingCell] = useState<string | null>(null)

  const weekIso = useMemo(() => weekStart.toISOString(), [weekStart])
  const stepWeeks = PERIODS.find((p) => p.value === period)!.weeks

  // `silent` refetches in the background: it leaves the grid on screen instead
  // of swapping it for the loading skeleton. Assigning someone used to blank
  // the whole grid and reset the mobile day pager, which read as "nothing
  // happened" — the assignment had in fact been saved.
  //
  // Each of the four requests is settled independently. With a single
  // `Promise.all`, one failing request (an expired token, a 429 from the global
  // limiter, a dropped connection) discarded *all four* results, so `schedule`
  // was never updated and a freshly-saved assignment stayed invisible until a
  // full page reload — exactly the "saves but the UI doesn't update" symptom.
  // Now a failure in one endpoint leaves the others' data applied.
  const load = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!opts?.silent) setIsLoading(true)
      try {
        const [sched, sh, tm, un] = await Promise.allSettled([
          apiClient.get<Schedule | null>(`/api/staff/schedule?weekOf=${weekIso}`),
          apiClient.get<ShiftTemplate[]>('/api/staff/shifts'),
          apiClient.get<TeamMemberWithClock[]>('/api/staff/team'),
          apiClient.get<StaffUnavailability[]>(`/api/staff/unavailability?weekOf=${weekIso}`),
        ])
        if (sched.status === 'fulfilled') setSchedule(sched.value)
        if (sh.status === 'fulfilled') setShifts(sh.value)
        if (tm.status === 'fulfilled') setTeam(tm.value)
        if (un.status === 'fulfilled') setUnavail(un.value)

        const failed = [sched, sh, tm, un].filter((r) => r.status === 'rejected')
        if (failed.length > 0) {
          console.error('[ScheduleTab] some schedule requests failed', failed)
          // Stay quiet on a background refresh: the caller has already applied
          // the authoritative result of its own mutation, so a toast here would
          // contradict the UI (and would overwrite the caller's success toast).
          if (!opts?.silent) onToast('Some schedule data could not be loaded. Try again.')
        }
      } finally {
        if (!opts?.silent) setIsLoading(false)
      }
    },
    [weekIso, onToast],
  )

  useEffect(() => {
    load()
  }, [load])

  // Reset the mobile day pager only when the week actually changes — not on
  // every background refresh.
  useEffect(() => {
    setDayIdx(0)
  }, [weekIso])

  // Dismiss the open assign dropdown on an outside click or Escape.
  // The grid renders every slot twice (desktop columns + the mobile pager are
  // both in the DOM, one hidden by CSS), so "inside" is matched by attribute
  // rather than by a single ref — a ref would bind to whichever copy rendered
  // last and treat a click on the visible dropdown as outside, closing it on
  // mousedown before the click could land.
  useEffect(() => {
    if (!openCell) return
    function onPointerDown(e: MouseEvent | TouchEvent) {
      const target = e.target as Element | null
      if (!target?.closest?.('[data-assign-open="true"]')) setOpenCell(null)
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpenCell(null)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('touchstart', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('touchstart', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [openCell])

  // Count scheduled reminders per assignment (small N — one call each).
  useEffect(() => {
    const assignments = schedule?.assignments ?? []
    if (assignments.length === 0) {
      setNotifCounts({})
      return
    }
    let cancelled = false
    Promise.all(
      assignments.map((a) =>
        apiClient
          .get<ShiftNotificationJob[]>(`/api/staff/assignments/${a.id}/notifications`)
          .then((jobs) => [a.id, jobs.filter((j) => j.status === 'scheduled').length] as const)
          .catch(() => [a.id, 0] as const),
      ),
    ).then((pairs) => {
      if (!cancelled) setNotifCounts(Object.fromEntries(pairs))
    })
    return () => {
      cancelled = true
    }
  }, [schedule])

  const productionDates = useMemo(
    () => (schedule?.productionDates ?? []).map((d) => new Date(d)),
    [schedule],
  )

  function assignmentFor(shiftId: string, date: Date): StaffAssignment | undefined {
    return schedule?.assignments.find((a) => a.shiftTemplateId === shiftId && sameDay(new Date(a.productionDate), date))
  }

  function availabilityStatus(userId: string, date: Date): string | undefined {
    return schedule?.availabilityRequests.find(
      (r) => r.userId === userId && sameDay(new Date(r.productionDate), date),
    )?.status
  }

  function nameFor(userId: string): string {
    return team.find((t) => t.id === userId)?.name ?? 'Unknown'
  }

  function unavailFor(userId: string): StaffUnavailability | undefined {
    return unavail.find((u) => u.userId === userId)
  }

  async function markUnavailable(userId: string) {
    try {
      await apiClient.post('/api/staff/unavailability', { userId, weekOf: weekIso })
      await load()
      onToast('Marked unavailable this week')
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not mark unavailable.')
    }
  }

  async function markAvailable(id: string) {
    try {
      await apiClient.delete(`/api/staff/unavailability/${id}`)
      await load()
      onToast('Marked available')
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not update availability.')
    }
  }

  async function handleCreate() {
    setCreating(true)
    try {
      await apiClient.post<Schedule>('/api/staff/schedule', {
        weekOf: weekIso,
        periodType: period,
        productionDates: [],
      })
      await load()
      onToast('Schedule created')
    } catch {
      onToast('Could not create the schedule. Try again.')
    } finally {
      setCreating(false)
    }
  }

  function toDateInputValue(d: Date): string {
    const y = d.getFullYear()
    const m = String(d.getMonth() + 1).padStart(2, '0')
    const day = String(d.getDate()).padStart(2, '0')
    return `${y}-${m}-${day}`
  }
  const weekEndDate = useMemo(() => {
    const d = new Date(weekStart)
    d.setDate(d.getDate() + 6)
    return d
  }, [weekStart])

  async function handleAddDay() {
    if (!schedule || !newDayDate) return
    setAddingDay(true)
    try {
      const updated = await apiClient.post<Schedule>(`/api/staff/schedule/${schedule.id}/days`, { date: newDayDate })
      setSchedule(updated)
      setShowAddDay(false)
      setNewDayDate('')
      onToast('Production day added')
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not add the day. Try again.')
    } finally {
      setAddingDay(false)
    }
  }

  // The POST returns the created/updated assignment, so the slot is filled in
  // from that response rather than waiting on a refetch. The name therefore
  // appears the moment the request resolves and cannot be left stale by a
  // failed or slow background refresh. The refetch that follows only reconciles
  // secondary data (availability marks, reminder counts).
  //
  // Deliberately no artificial delay before refetching: the POST does not
  // resolve until Prisma has committed, and an immediate `GET /schedule`
  // verifiably returns the new assignment — so a sleep would only make every
  // assignment slower while hiding, rather than fixing, a stale read.
  async function assign(shiftId: string, date: Date, userId: string, cellKey: string) {
    if (!schedule || pendingCell === cellKey) return
    setPendingCell(cellKey)
    setOpenCell(null)
    try {
      const created = await apiClient.post<StaffAssignment>(
        `/api/staff/schedule/${schedule.id}/assign`,
        { userId, shiftTemplateId: shiftId, productionDate: date.toISOString() },
      )
      // One assignment per (shift, production date): drop any existing one for
      // this slot, then add the new row.
      setSchedule((prev) =>
        prev
          ? {
              ...prev,
              assignments: [
                ...prev.assignments.filter(
                  (a) => !(a.shiftTemplateId === shiftId && sameDay(new Date(a.productionDate), date)),
                ),
                created,
              ],
            }
          : prev,
      )
      onToast(`${nameFor(userId)} assigned`)
      await load({ silent: true })
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not assign. Try again.')
      // Re-sync so the slot reflects what the server actually holds.
      await load({ silent: true })
    } finally {
      setPendingCell(null)
    }
  }

  async function unassign(assignmentId: string, cellKey: string) {
    if (pendingCell === cellKey) return
    setPendingCell(cellKey)
    setOpenCell(null)
    try {
      await apiClient.delete(`/api/staff/assignments/${assignmentId}`)
      // Clear the slot immediately — same reasoning as assign.
      setSchedule((prev) =>
        prev ? { ...prev, assignments: prev.assignments.filter((a) => a.id !== assignmentId) } : prev,
      )
      onToast('Assignment removed')
      await load({ silent: true })
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not remove assignment. Try again.')
      await load({ silent: true })
    } finally {
      setPendingCell(null)
    }
  }

  async function sendAvailability() {
    if (!schedule) return
    try {
      await apiClient.post(`/api/staff/schedule/${schedule.id}/send-availability`, {})
      await load()
      onToast('Availability requests sent')
    } catch {
      onToast('Could not send requests. Try again.')
    }
  }

  function renderSlot(shift: ShiftTemplate, date: Date) {
    const cellKey = `${shift.id}|${date.toISOString()}`
    const assignment = assignmentFor(shift.id, date)
    const isOpen = openCell === cellKey
    const isPending = pendingCell === cellKey
    const mark = assignment ? availabilityMark(availabilityStatus(assignment.userId, date)) : null
    // Only staff are assignable to a production shift (owners/admins manage the
    // schedule rather than working it) — same filter as the availability strip.
    const assignableStaff = team.filter((m) => m.role === 'STAFF')

    return (
      <div key={shift.id} className="rounded-xl border border-espresso/10 bg-white p-3">
        <div className="text-xs font-medium text-espresso">
          {shift.name}{' '}
          <span className="font-normal text-espresso/40">
            {formatTime12h(shift.startTime)}–{formatTime12h(shift.endTime)}
          </span>
        </div>

        <div className="relative mt-2" data-assign-open={isOpen ? 'true' : undefined}>
          {assignment ? (
            <div className="flex items-center gap-1.5">
              {/* The name chip reassigns; the × removes. */}
              <button
                type="button"
                disabled={!isAdmin || isPending}
                onClick={() => setOpenCell(isOpen ? null : cellKey)}
                title={isAdmin ? 'Change who is assigned' : undefined}
                className="flex min-h-9 flex-1 items-center gap-1.5 rounded-lg bg-warm-dough px-2.5 py-1.5 text-left text-sm text-espresso disabled:cursor-default disabled:opacity-60 enabled:hover:bg-warm-dough/70"
              >
                <span className="truncate">{nameFor(assignment.userId)}</span>
                {mark && <span className={`shrink-0 ${mark.className}`}>{mark.mark}</span>}
                {isAdmin && <ChevronDown className="ml-auto h-3.5 w-3.5 shrink-0 text-espresso/30" />}
              </button>
              {isAdmin && (
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => unassign(assignment.id, cellKey)}
                  aria-label={`Remove ${nameFor(assignment.userId)} from ${shift.name}`}
                  title="Remove assignment"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-espresso/10 text-espresso/40 transition-colors enabled:hover:border-brick-oven/40 enabled:hover:text-brick-oven disabled:opacity-40"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          ) : isAdmin ? (
            <button
              type="button"
              disabled={isPending}
              onClick={() => setOpenCell(isOpen ? null : cellKey)}
              className="flex min-h-9 w-full items-center gap-1 rounded-lg border border-dashed border-espresso/25 px-2.5 py-1.5 text-sm text-espresso/50 transition-colors enabled:hover:border-brick-oven/50 enabled:hover:text-brick-oven disabled:opacity-60"
            >
              <Plus className="h-3.5 w-3.5 shrink-0" />
              <span>{isPending ? 'Assigning…' : 'Assign staff'}</span>
              <ChevronDown className="ml-auto h-3.5 w-3.5 shrink-0" />
            </button>
          ) : (
            <div className="text-sm text-espresso/30">— unassigned —</div>
          )}

          {isOpen && isAdmin && (
            <div className="absolute left-0 right-0 top-full z-20 mt-1 max-h-64 min-w-[10rem] overflow-y-auto rounded-lg border border-espresso/15 bg-white p-1 shadow-lg">
              {assignableStaff.length === 0 ? (
                <p className="px-2 py-1.5 text-xs text-espresso/40">No staff members yet</p>
              ) : (
                assignableStaff.map((member) => {
                  const memberUnavailable = !!unavailFor(member.id)
                  const isCurrent = assignment?.userId === member.id
                  return (
                    <button
                      key={member.id}
                      type="button"
                      onClick={() => assign(shift.id, date, member.id, cellKey)}
                      title={
                        memberUnavailable
                          ? `${member.name} is marked unavailable this week — assigning anyway is allowed`
                          : undefined
                      }
                      className={`flex min-h-9 w-full items-center gap-1.5 rounded px-2 py-1.5 text-left text-sm hover:bg-warm-dough ${
                        memberUnavailable ? 'text-espresso/40' : 'text-espresso'
                      }`}
                    >
                      <span className="truncate">{member.name}</span>
                      {/* Unavailable staff stay selectable — greyed and flagged,
                          not blocked (a manager may still need to roster them). */}
                      {memberUnavailable && (
                        <span className="shrink-0 text-xs italic text-golden-crust">(unavailable)</span>
                      )}
                      {isCurrent && <Check className="ml-auto h-3.5 w-3.5 shrink-0 text-green-600" />}
                    </button>
                  )
                })
              )}
            </div>
          )}
        </div>

        {assignment && (notifCounts[assignment.id] ?? 0) > 0 && (
          <div className="mt-1.5 text-[10px] text-espresso/30">
            🔔 {notifCounts[assignment.id]} reminder{notifCounts[assignment.id] === 1 ? '' : 's'} scheduled
          </div>
        )}
      </div>
    )
  }

  function renderDayColumn(date: Date) {
    return (
      <div key={date.toISOString()} className="flex flex-col gap-3">
        <div>
          <div className="font-medium text-espresso">{dayHeading(date)}</div>
          <div className="text-xs text-espresso/40">Production night</div>
        </div>
        {shifts.map((shift) => renderSlot(shift, date))}
      </div>
    )
  }

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-medium text-espresso">Staff schedule</h1>
          <div className="mt-1 flex items-center gap-2 text-sm text-espresso/50">
            <button
              type="button"
              aria-label="Previous period"
              onClick={() => setWeekStart((w) => addWeeks(w, -stepWeeks))}
              className="flex h-6 w-6 items-center justify-center rounded hover:bg-espresso/5"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span>{formatWeekRange(weekStart)}</span>
            <button
              type="button"
              aria-label="Next period"
              onClick={() => setWeekStart((w) => addWeeks(w, stepWeeks))}
              className="flex h-6 w-6 items-center justify-center rounded hover:bg-espresso/5"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex gap-1.5">
          {PERIODS.map((p) => (
            <button
              key={p.value}
              type="button"
              onClick={() => setPeriod(p.value)}
              className={`rounded-full px-3 py-1 text-xs ${
                period === p.value ? 'bg-espresso text-white' : 'bg-warm-dough text-espresso/60'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <div className="mt-6 h-64 animate-pulse rounded-2xl bg-warm-dough" />
      ) : !schedule ? (
        <div className="mt-6 flex flex-col items-center gap-3 py-16 text-center">
          <Calendar className="h-8 w-8 text-espresso/20" />
          <p className="text-sm text-espresso/50">No schedule yet for this period</p>
          {isAdmin ? (
            <button
              type="button"
              disabled={creating}
              onClick={handleCreate}
              className="mt-2 min-h-12 rounded-lg bg-brick-oven px-4 text-sm font-medium text-white disabled:opacity-60"
            >
              {creating ? 'Creating...' : 'Create schedule →'}
            </button>
          ) : (
            <p className="text-xs text-espresso/40">Ask an owner or admin to create the schedule.</p>
          )}
        </div>
      ) : (
        <div className="mt-6">
          {isAdmin && (
            <div className="mb-4">
              <div className="flex flex-wrap items-center gap-3">
                {schedule.status === 'DRAFT' ? (
                  <button
                    type="button"
                    onClick={sendAvailability}
                    className="rounded-lg bg-espresso px-4 py-2 text-sm font-medium text-white"
                  >
                    Send availability requests to all staff
                  </button>
                ) : (
                  <div className="text-sm text-espresso/50">Requests sent — waiting for responses</div>
                )}
                <button
                  type="button"
                  onClick={() => setShowAddDay((v) => !v)}
                  className="rounded-lg border border-espresso/20 px-3 py-2 text-sm text-espresso/50 transition-colors hover:border-espresso/40 hover:text-espresso"
                >
                  + Add day
                </button>
              </div>

              {showAddDay && (
                <div className="mt-4 rounded-xl bg-warm-dough p-4">
                  <p className="mb-3 text-sm font-medium text-espresso">Add production day</p>
                  <div className="flex flex-wrap items-end gap-3">
                    <div>
                      <label className="mb-1 block text-xs text-espresso/50">Date</label>
                      <input
                        type="date"
                        value={newDayDate}
                        onChange={(e) => setNewDayDate(e.target.value)}
                        min={toDateInputValue(weekStart)}
                        max={toDateInputValue(weekEndDate)}
                        className="rounded-lg border border-espresso/10 bg-white px-3 py-2 text-sm text-espresso outline-none focus:border-brick-oven/50"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={addingDay || !newDayDate}
                        onClick={handleAddDay}
                        className="rounded-lg bg-brick-oven px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
                      >
                        {addingDay ? 'Adding...' : 'Add'}
                      </button>
                      <button
                        type="button"
                        disabled={addingDay}
                        onClick={() => {
                          setShowAddDay(false)
                          setNewDayDate('')
                        }}
                        className="text-sm text-espresso/50 hover:text-espresso"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                  <p className="mt-2 text-xs text-espresso/40">
                    Adds an empty column to the grid; assign staff to it as usual.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Staff availability for the week — mark someone off for the whole
              week (they grey out in the assign picker). */}
          <div className="mb-6 rounded-xl border border-espresso/10 bg-white p-4">
            <div className="text-xs font-medium uppercase tracking-wider text-espresso/50">Staff availability</div>
            <div className="mt-3 flex flex-col gap-2">
              {team
                .filter((m) => m.role === 'STAFF')
                .map((member) => {
                  const off = unavailFor(member.id)
                  return (
                    <div key={member.id} className="flex items-center justify-between gap-2 text-sm">
                      <span className={off ? 'italic text-espresso/30' : 'text-espresso'}>
                        {member.name}
                        {off && ' · Unavailable this week'}
                      </span>
                      {isAdmin &&
                        (off ? (
                          <button
                            type="button"
                            onClick={() => markAvailable(off.id)}
                            className="shrink-0 text-xs text-brick-oven hover:text-brick-oven/80"
                          >
                            Mark available
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => markUnavailable(member.id)}
                            className="shrink-0 text-xs text-espresso/40 hover:text-brick-oven"
                          >
                            Mark unavailable
                          </button>
                        ))}
                    </div>
                  )
                })}
            </div>
          </div>

          {/* Desktop: all production days as columns */}
          <div
            className="hidden gap-4 md:grid"
            style={{ gridTemplateColumns: `repeat(${Math.max(productionDates.length, 1)}, minmax(0, 1fr))` }}
          >
            {productionDates.map(renderDayColumn)}
          </div>

          {/* Mobile: one day at a time with a pager */}
          <div className="md:hidden">
            {productionDates.length > 1 && (
              <div className="mb-3 flex items-center justify-between">
                <button
                  type="button"
                  aria-label="Previous day"
                  disabled={dayIdx === 0}
                  onClick={() => setDayIdx((i) => Math.max(0, i - 1))}
                  className="flex h-8 w-8 items-center justify-center rounded hover:bg-espresso/5 disabled:opacity-30"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="text-xs text-espresso/50">
                  Day {dayIdx + 1} of {productionDates.length}
                </span>
                <button
                  type="button"
                  aria-label="Next day"
                  disabled={dayIdx >= productionDates.length - 1}
                  onClick={() => setDayIdx((i) => Math.min(productionDates.length - 1, i + 1))}
                  className="flex h-8 w-8 items-center justify-center rounded hover:bg-espresso/5 disabled:opacity-30"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )}
            {productionDates[dayIdx] && renderDayColumn(productionDates[dayIdx])}
          </div>
        </div>
      )}
    </div>
  )
}

export default ScheduleTab
