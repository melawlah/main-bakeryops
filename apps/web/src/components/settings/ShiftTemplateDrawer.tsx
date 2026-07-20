import { useEffect, useMemo, useState } from 'react'
import type { ShiftTemplate } from '@bakeryops/shared'
import { apiClient } from '../../lib/api'
import { computeShiftMeta } from '../../utils/shift'

interface ShiftTemplateDrawerProps {
  open: boolean
  // null shift + open === "add mode"; a ShiftTemplate === "edit mode".
  shift: ShiftTemplate | null
  onClose: () => void
  onSaved: (message: string) => void
}

function ShiftTemplateDrawer({ open, shift, onClose, onSaved }: ShiftTemplateDrawerProps) {
  const isEdit = shift !== null

  const [name, setName] = useState('')
  const [startTime, setStartTime] = useState('17:00')
  const [endTime, setEndTime] = useState('23:00')
  // Overridable — when null, crossesMidnight follows the auto-calc.
  const [crossesOverride, setCrossesOverride] = useState<boolean | null>(null)

  const [errors, setErrors] = useState<Record<string, string>>({})
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [showArchiveConfirm, setShowArchiveConfirm] = useState(false)
  const [isArchiving, setIsArchiving] = useState(false)

  useEffect(() => {
    if (!open) return
    setName(shift?.name ?? '')
    setStartTime(shift?.startTime ?? '17:00')
    setEndTime(shift?.endTime ?? '23:00')
    setCrossesOverride(shift ? shift.crossesMidnight : null)
    setErrors({})
    setSubmitError(null)
    setShowArchiveConfirm(false)
  }, [open, shift])

  const meta = useMemo(
    () => computeShiftMeta(startTime, endTime, crossesOverride ?? undefined),
    [startTime, endTime, crossesOverride],
  )

  function validate(): Record<string, string> {
    const next: Record<string, string> = {}
    const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/
    if (name.trim().length === 0) next.name = 'Name is required'
    if (!timeRe.test(startTime)) next.startTime = 'Must be HH:MM (24h)'
    if (!timeRe.test(endTime)) next.endTime = 'Must be HH:MM (24h)'
    return next
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    const next = validate()
    setErrors(next)
    setSubmitError(null)
    if (Object.keys(next).length > 0) return

    const payload = {
      name: name.trim(),
      startTime,
      endTime,
      crossesMidnight: meta.crossesMidnight,
      durationHours: meta.durationHours,
    }
    setIsSubmitting(true)
    try {
      if (isEdit) {
        await apiClient.patch(`/api/staff/shifts/${shift.id}`, payload)
        onSaved('Shift updated')
      } else {
        await apiClient.post('/api/staff/shifts', payload)
        onSaved('Shift added')
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Something went wrong. Try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  async function handleArchive() {
    if (!shift) return
    setIsArchiving(true)
    try {
      await apiClient.delete(`/api/staff/shifts/${shift.id}`)
      onSaved('Shift archived')
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Something went wrong. Try again.')
    } finally {
      setIsArchiving(false)
    }
  }

  return (
    <>
      <div
        onClick={onClose}
        className={`fixed inset-0 z-40 bg-espresso/20 transition-opacity duration-300 ${
          open ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
      />
      <div
        className={`fixed inset-x-0 bottom-0 z-50 max-h-[90vh] overflow-y-auto rounded-t-2xl bg-flour-white p-6 transition-transform duration-300 md:inset-y-0 md:right-0 md:left-auto md:h-full md:max-h-none md:w-full md:max-w-md md:rounded-t-none md:rounded-l-2xl md:p-8 ${
          open ? 'translate-x-0 translate-y-0' : 'translate-y-full md:translate-y-0 md:translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between">
          <h2 className="font-display text-xl text-espresso">{isEdit ? 'Edit shift' : 'Add shift'}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center text-espresso/40 hover:text-espresso"
          >
            ×
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-5">
          <div>
            <label htmlFor="shiftName" className="block text-sm font-medium text-espresso">
              Name
            </label>
            <input
              id="shiftName"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
            />
            {errors.name && <p className="mt-1 text-xs text-brick-oven">{errors.name}</p>}
          </div>

          <div className="flex gap-4">
            <div className="flex-1">
              <label htmlFor="startTime" className="block text-sm font-medium text-espresso">
                Start time
              </label>
              <input
                id="startTime"
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
              />
              {errors.startTime && <p className="mt-1 text-xs text-brick-oven">{errors.startTime}</p>}
            </div>
            <div className="flex-1">
              <label htmlFor="endTime" className="block text-sm font-medium text-espresso">
                End time
              </label>
              <input
                id="endTime"
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
              />
              {errors.endTime && <p className="mt-1 text-xs text-brick-oven">{errors.endTime}</p>}
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm text-espresso">
            <input
              type="checkbox"
              checked={meta.crossesMidnight}
              onChange={(e) => setCrossesOverride(e.target.checked)}
              className="h-4 w-4"
            />
            Crosses midnight
          </label>

          <div className="rounded-xl bg-warm-dough p-3 text-sm text-espresso/70">
            Duration: <span className="font-medium text-espresso">{meta.durationHours} hours</span>{' '}
            <span className="text-espresso/40">(auto-calculated)</span>
          </div>

          {submitError && <p className="text-xs text-brick-oven">{submitError}</p>}

          <button
            type="submit"
            disabled={isSubmitting}
            className="min-h-12 w-full rounded-lg bg-brick-oven text-white disabled:opacity-60"
          >
            {isSubmitting ? 'Saving...' : isEdit ? 'Save changes' : 'Add shift'}
          </button>
        </form>

        {isEdit && (
          <div className="mt-8 border-t border-espresso/10 pt-6">
            {showArchiveConfirm ? (
              <div className="rounded-xl border border-brick-oven/20 bg-brick-oven/5 p-4">
                <p className="text-sm text-espresso">Archive this shift? It won't be available for scheduling.</p>
                <div className="mt-3 flex items-center gap-3">
                  <button
                    type="button"
                    disabled={isArchiving}
                    onClick={handleArchive}
                    className="rounded-lg bg-brick-oven px-4 py-2 text-sm text-white disabled:opacity-60"
                  >
                    {isArchiving ? 'Archiving...' : 'Yes, archive'}
                  </button>
                  <button
                    type="button"
                    disabled={isArchiving}
                    onClick={() => setShowArchiveConfirm(false)}
                    className="text-sm text-espresso/50 hover:text-espresso"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setShowArchiveConfirm(true)}
                className="text-sm text-espresso/40 hover:text-espresso/60"
              >
                Archive shift
              </button>
            )}
          </div>
        )}
      </div>
    </>
  )
}

export default ShiftTemplateDrawer
