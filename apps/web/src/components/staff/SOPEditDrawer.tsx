import { useEffect, useState } from 'react'
import type { SOP, SOPCategory } from '@bakeryops/shared'
import { apiClient } from '../../lib/api'

interface SOPEditDrawerProps {
  open: boolean
  // null sop + open === add mode; a SOP === edit mode.
  sop: SOP | null
  onClose: () => void
  onSaved: (message: string) => void
}

const CATEGORIES: SOPCategory[] = ['Production', 'Cleaning & Security', 'Packaging', 'General']

function SOPEditDrawer({ open, sop, onClose, onSaved }: SOPEditDrawerProps) {
  const isEdit = sop !== null

  const [title, setTitle] = useState('')
  const [category, setCategory] = useState<SOPCategory>('Production')
  const [content, setContent] = useState('')
  const [order, setOrder] = useState('')

  const [errors, setErrors] = useState<Record<string, string>>({})
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [showArchiveConfirm, setShowArchiveConfirm] = useState(false)
  const [isArchiving, setIsArchiving] = useState(false)

  useEffect(() => {
    if (!open) return
    setTitle(sop?.title ?? '')
    setCategory(sop?.category ?? 'Production')
    setContent(sop?.content ?? '')
    setOrder(sop ? String(sop.order) : '')
    setErrors({})
    setSubmitError(null)
    setShowArchiveConfirm(false)
  }, [open, sop])

  function validate(): Record<string, string> {
    const next: Record<string, string> = {}
    if (title.trim().length === 0) next.title = 'Title is required'
    if (content.trim().length === 0) next.content = 'Content is required'
    return next
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    const next = validate()
    setErrors(next)
    setSubmitError(null)
    if (Object.keys(next).length > 0) return

    const payload = {
      title: title.trim(),
      category,
      content,
      ...(order.trim().length > 0 ? { order: Number(order) } : {}),
    }
    setIsSubmitting(true)
    try {
      if (isEdit) {
        await apiClient.patch(`/api/sops/${sop.id}`, payload)
        onSaved('SOP updated')
      } else {
        await apiClient.post('/api/sops', payload)
        onSaved('SOP added')
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Something went wrong. Try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  async function handleArchive() {
    if (!sop) return
    setIsArchiving(true)
    try {
      await apiClient.delete(`/api/sops/${sop.id}`)
      onSaved('SOP archived')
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
        className={`fixed inset-x-0 bottom-0 z-50 max-h-[90vh] overflow-y-auto rounded-t-2xl bg-flour-white p-6 transition-transform duration-300 md:inset-y-0 md:right-0 md:left-auto md:h-full md:max-h-none md:w-full md:max-w-lg md:rounded-t-none md:rounded-l-2xl md:p-8 ${
          open ? 'translate-x-0 translate-y-0' : 'translate-y-full md:translate-y-0 md:translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between">
          <h2 className="font-display text-xl text-espresso">{isEdit ? 'Edit SOP' : 'Add SOP'}</h2>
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
            <label htmlFor="sopTitle" className="block text-sm font-medium text-espresso">
              Title
            </label>
            <input
              id="sopTitle"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
            />
            {errors.title && <p className="mt-1 text-xs text-brick-oven">{errors.title}</p>}
          </div>

          <div>
            <label htmlFor="sopCategory" className="block text-sm font-medium text-espresso">
              Category
            </label>
            <select
              id="sopCategory"
              value={category}
              onChange={(e) => setCategory(e.target.value as SOPCategory)}
              className="mt-1.5 min-h-12 w-full rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
            >
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="sopContent" className="block text-sm font-medium text-espresso">
              Content
            </label>
            <textarea
              id="sopContent"
              rows={10}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Write the SOP content here. Each line becomes a checklist item."
              className="mt-1.5 w-full rounded-xl border border-espresso/15 bg-flour-white p-3 text-sm text-espresso outline-none focus:border-brick-oven/50"
            />
            {errors.content && <p className="mt-1 text-xs text-brick-oven">{errors.content}</p>}
          </div>

          <div>
            <label htmlFor="sopOrder" className="block text-sm font-medium text-espresso">
              Order
            </label>
            <input
              id="sopOrder"
              type="number"
              value={order}
              onChange={(e) => setOrder(e.target.value)}
              placeholder="Leave blank to add at the end"
              className="mt-1.5 min-h-12 w-32 rounded-xl border border-espresso/15 bg-flour-white px-4 text-espresso outline-none focus:border-brick-oven/50"
            />
            <p className="mt-1 text-xs text-espresso/40">Lower numbers appear first.</p>
          </div>

          {submitError && <p className="text-xs text-brick-oven">{submitError}</p>}

          <button
            type="submit"
            disabled={isSubmitting}
            className="min-h-12 w-full rounded-lg bg-brick-oven text-white disabled:opacity-60"
          >
            {isSubmitting ? 'Saving...' : 'Save SOP'}
          </button>
        </form>

        {isEdit && (
          <div className="mt-8 border-t border-espresso/10 pt-6">
            {showArchiveConfirm ? (
              <div className="rounded-xl border border-brick-oven/20 bg-brick-oven/5 p-4">
                <p className="text-sm text-espresso">Archive this SOP? It will no longer appear for staff.</p>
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
                Archive SOP
              </button>
            )}
          </div>
        )}
      </div>
    </>
  )
}

export default SOPEditDrawer
