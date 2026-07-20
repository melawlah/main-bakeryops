import { useEffect, useMemo, useState } from 'react'
import { FileText, Pencil } from 'lucide-react'
import type { SOP } from '@bakeryops/shared'
import { useAuth } from '../../context/AuthContext'
import { apiClient } from '../../lib/api'
import SOPDetailDrawer from './SOPDetailDrawer'
import SOPEditDrawer from './SOPEditDrawer'

function SOPsTab({ onToast }: { onToast: (m: string) => void }) {
  const { isAdmin } = useAuth()
  const [sops, setSops] = useState<SOP[] | null>(null)
  const [detail, setDetail] = useState<SOP | null>(null)
  const [editOpen, setEditOpen] = useState(false)
  const [editTarget, setEditTarget] = useState<SOP | null>(null)

  async function load() {
    setSops(await apiClient.get<SOP[]>('/api/sops'))
  }
  useEffect(() => {
    load()
  }, [])

  // Group by category, preserving each SOP's order within a category.
  const grouped = useMemo(() => {
    const map = new Map<string, SOP[]>()
    for (const sop of sops ?? []) {
      const list = map.get(sop.category) ?? []
      list.push(sop)
      map.set(sop.category, list)
    }
    return [...map.entries()]
  }, [sops])

  if (!sops) {
    return (
      <div className="flex flex-col gap-3">
        <div className="h-16 animate-pulse rounded-xl bg-warm-dough" />
        <div className="h-16 animate-pulse rounded-xl bg-warm-dough" />
      </div>
    )
  }

  return (
    <div>
      {isAdmin && (
        <div className="mb-4 flex items-center justify-end">
          <button
            type="button"
            onClick={() => {
              setEditTarget(null)
              setEditOpen(true)
            }}
            className="min-h-11 rounded-lg bg-brick-oven px-4 text-sm font-medium text-white"
          >
            + Add SOP
          </button>
        </div>
      )}

      {grouped.length === 0 ? (
        <p className="py-10 text-center text-sm text-espresso/50">No SOPs yet.</p>
      ) : (
        grouped.map(([category, list]) => (
          <div key={category} className="mb-6">
            <div className="mb-3 text-xs font-medium uppercase tracking-widest text-espresso/40">{category}</div>
            <div className="flex flex-col gap-2">
              {list.map((sop) => (
                <div
                  key={sop.id}
                  className="flex items-center gap-3 rounded-xl border border-espresso/10 bg-white p-4"
                >
                  <button
                    type="button"
                    onClick={() => setDetail(sop)}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    <FileText className="h-5 w-5 shrink-0 text-espresso/40" />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-espresso">{sop.title}</div>
                      <div className="text-xs text-espresso/40">{sop.category}</div>
                    </div>
                  </button>
                  {isAdmin && (
                    <button
                      type="button"
                      aria-label="Edit SOP"
                      onClick={() => {
                        setEditTarget(sop)
                        setEditOpen(true)
                      }}
                      className="flex h-8 w-8 shrink-0 items-center justify-center text-espresso/40 hover:text-espresso"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        ))
      )}

      <SOPDetailDrawer sop={detail} onClose={() => setDetail(null)} />
      <SOPEditDrawer
        open={editOpen}
        sop={editTarget}
        onClose={() => setEditOpen(false)}
        onSaved={(message) => {
          setEditOpen(false)
          load()
          onToast(message)
        }}
      />
    </div>
  )
}

export default SOPsTab
