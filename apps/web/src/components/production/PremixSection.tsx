import { useState } from 'react'
import type { PremixStatus } from '@bakeryops/shared'

type PremixLevel = 'sufficient' | 'low' | 'empty'

function premixLevel(premixCount: number, mixesNeeded: number): PremixLevel {
  if (premixCount === 0) return 'empty'
  if (premixCount >= mixesNeeded) return 'sufficient'
  return 'low'
}

function formatUpdatedAt(date: Date): string {
  const weekday = date.toLocaleDateString('en-US', { weekday: 'short' })
  const time = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase()
  return `${weekday} ${time}`
}

interface PremixSectionProps {
  // Nullable so the section can render immediately (as 0) while premix data
  // is still loading — it must never be conditionally hidden.
  premix: PremixStatus | null
  mixesNeeded: number
  onAdd: (count: number, notes: string) => Promise<void>
  onSet: (count: number, notes: string) => Promise<void>
}

function PremixSection({ premix, mixesNeeded, onAdd, onSet }: PremixSectionProps) {
  const [mode, setMode] = useState<'none' | 'add' | 'set'>('none')
  const [countInput, setCountInput] = useState('')
  const [noteInput, setNoteInput] = useState('')
  const [busy, setBusy] = useState(false)

  const currentCount = premix?.currentCount ?? 0
  const level = premixLevel(currentCount, mixesNeeded)
  const fillPercent = mixesNeeded > 0 ? Math.min(100, (currentCount / mixesNeeded) * 100) : currentCount > 0 ? 100 : 0
  const surplus = currentCount - mixesNeeded
  const barColor = level === 'sufficient' ? 'bg-espresso' : level === 'low' ? 'bg-golden-crust' : 'bg-brick-oven'
  const trackColor = level === 'sufficient' ? 'bg-espresso/20' : 'bg-white'

  function openForm(next: 'add' | 'set') {
    setMode(next)
    setCountInput('')
    setNoteInput('')
  }

  async function submit() {
    const n = Number(countInput)
    if (countInput.trim().length === 0 || !Number.isInteger(n) || n < 0) return
    setBusy(true)
    try {
      if (mode === 'add') await onAdd(n, noteInput.trim())
      else await onSet(n, noteInput.trim())
      setMode('none')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-4 rounded-2xl border border-espresso/10 bg-white p-5">
      <div className="text-xs font-medium uppercase tracking-wider text-espresso/50">Premixes on hand</div>
      <div className="mt-1 flex items-baseline gap-3">
        <span className="text-3xl font-medium text-espresso">{currentCount}</span>
        {premix?.updatedByName && premix.updatedAt && (
          <span className="text-xs text-espresso/40">
            last updated by {premix.updatedByName}, {formatUpdatedAt(new Date(premix.updatedAt))}
          </span>
        )}
      </div>

      {/* Premix vs mixes-needed indicator */}
      <div className="mt-4">
        <div className="text-sm text-espresso/60">This week needs {mixesNeeded} mixes</div>
        <div className="mt-2 flex items-center gap-3">
          <div className={`h-2.5 flex-1 overflow-hidden rounded-full ${trackColor}`}>
            <div className={`h-full rounded-full ${barColor}`} style={{ width: `${fillPercent}%` }} />
          </div>
          <span className="shrink-0 text-xs text-espresso/50">
            {currentCount} available · {surplus >= 0 ? `${surplus} surplus` : `${Math.abs(surplus)} short`}
          </span>
        </div>
      </div>

      {mode === 'none' ? (
        <div className="mt-4 flex items-center gap-3">
          <button
            type="button"
            onClick={() => openForm('add')}
            className="min-h-11 rounded-lg bg-brick-oven px-4 text-sm font-medium text-white"
          >
            + Add premixes
          </button>
          <button
            type="button"
            onClick={() => openForm('set')}
            className="min-h-11 rounded-lg border border-espresso/20 px-4 text-sm text-espresso"
          >
            Set count
          </button>
        </div>
      ) : (
        <div className="mt-4 rounded-xl bg-warm-dough p-4">
          <label className="block text-sm text-espresso">
            {mode === 'add' ? 'How many premixes did you make?' : 'Set current premix count to:'}
          </label>
          <input
            type="number"
            value={countInput}
            onChange={(e) => setCountInput(e.target.value)}
            autoFocus
            className="mt-1.5 min-h-11 w-32 rounded-lg border border-espresso/15 bg-flour-white px-3 text-espresso outline-none focus:border-brick-oven/50"
          />
          <label className="mt-3 block text-xs text-espresso/50">
            {mode === 'set' ? 'Optional note: e.g. "Counted this morning"' : 'Optional note:'}
          </label>
          <input
            type="text"
            value={noteInput}
            onChange={(e) => setNoteInput(e.target.value)}
            className="mt-1.5 min-h-11 w-full rounded-lg border border-espresso/15 bg-flour-white px-3 text-espresso outline-none focus:border-brick-oven/50"
          />
          <div className="mt-3 flex items-center gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={submit}
              className="min-h-11 rounded-lg bg-brick-oven px-4 text-sm font-medium text-white disabled:opacity-60"
            >
              {busy ? 'Saving...' : 'Save'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setMode('none')}
              className="text-sm text-espresso/50 hover:text-espresso"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export default PremixSection
