import { useEffect, useState } from 'react'
import type { SOP } from '@bakeryops/shared'

interface SOPDetailDrawerProps {
  sop: SOP | null
  onClose: () => void
}

// A content line that looks like a checklist item (starts with "- " or "* ").
function isChecklistLine(line: string): boolean {
  return /^\s*[-*]\s+/.test(line)
}

function stripBullet(line: string): string {
  return line.replace(/^\s*[-*]\s+/, '')
}

function SOPDetailDrawer({ sop, onClose }: SOPDetailDrawerProps) {
  const open = sop !== null
  // Checkbox state is local only (reference during a shift — never persisted).
  const [checked, setChecked] = useState<Record<number, boolean>>({})

  useEffect(() => {
    if (sop) setChecked({})
  }, [sop])

  const lines = sop ? sop.content.split('\n') : []

  return (
    <>
      <div
        onClick={onClose}
        className={`fixed inset-0 z-40 bg-espresso/20 transition-opacity duration-300 ${
          open ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
      />
      <div
        className={`fixed inset-0 z-50 overflow-y-auto bg-flour-white p-6 transition-transform duration-300 md:inset-y-0 md:right-0 md:left-auto md:h-full md:w-full md:max-w-lg md:p-8 ${
          open ? 'translate-x-0 translate-y-0' : 'translate-x-full'
        }`}
      >
        {sop && (
          <>
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="font-display text-2xl text-espresso">{sop.title}</h2>
                <span className="mt-2 inline-block rounded-full bg-warm-dough px-2 py-0.5 text-xs text-espresso/60">
                  {sop.category}
                </span>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="flex h-8 w-8 shrink-0 items-center justify-center text-espresso/40 hover:text-espresso"
              >
                ×
              </button>
            </div>

            <div className="mt-6 flex flex-col gap-1">
              {lines.map((line, i) =>
                isChecklistLine(line) ? (
                  <label key={i} className="flex items-start gap-2 py-1 text-sm text-espresso">
                    <input
                      type="checkbox"
                      checked={checked[i] ?? false}
                      onChange={(e) => setChecked((c) => ({ ...c, [i]: e.target.checked }))}
                      className="mt-0.5 h-4 w-4 shrink-0"
                    />
                    <span className={checked[i] ? 'text-espresso/40 line-through' : ''}>{stripBullet(line)}</span>
                  </label>
                ) : (
                  <p key={i} className="whitespace-pre-line text-sm text-espresso/70">
                    {line}
                  </p>
                ),
              )}
            </div>
          </>
        )}
      </div>
    </>
  )
}

export default SOPDetailDrawer
