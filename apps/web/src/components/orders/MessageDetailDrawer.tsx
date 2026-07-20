import { useEffect, useState } from 'react'
import { MessageCircle } from 'lucide-react'
import type { WhatsAppMessage } from '@bakeryops/shared'
import { apiClient } from '../../lib/api'
import NewOrderDrawer from './NewOrderDrawer'

interface MessageDetailDrawerProps {
  message: WhatsAppMessage | null
  onClose: () => void
  // Called after the message changes state (order created / resolved) so the
  // parent can refetch and show a toast.
  onChanged: (toast: string) => void
}

function timeLabel(value: Date | string): string {
  return new Date(value).toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

function MessageDetailDrawer({ message, onClose, onChanged }: MessageDetailDrawerProps) {
  const open = message !== null
  const [busy, setBusy] = useState(false)
  const [confirmResolve, setConfirmResolve] = useState(false)
  const [orderDrawerOpen, setOrderDrawerOpen] = useState(false)

  useEffect(() => {
    setConfirmResolve(false)
    setOrderDrawerOpen(false)
  }, [message])

  async function markResolved() {
    if (!message) return
    setBusy(true)
    try {
      await apiClient.post(`/api/whatsapp/messages/${message.id}/review`, {})
      onChanged('Message resolved')
      onClose()
    } catch (err) {
      onChanged(err instanceof Error ? err.message : 'Could not resolve. Try again.')
    } finally {
      setBusy(false)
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
        {message && (
          <>
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <MessageCircle className="h-5 w-5 text-golden-crust" />
                  <h2 className="font-display text-xl text-espresso">{message.client?.name ?? message.from}</h2>
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <span className="rounded-full bg-golden-crust/15 px-2 py-0.5 text-xs text-golden-crust">Needs review</span>
                  <span className="text-xs text-espresso/40">{timeLabel(message.timestamp)}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="flex h-8 w-8 items-center justify-center text-espresso/40 hover:text-espresso"
              >
                ×
              </button>
            </div>

            <div className="mt-6">
              <div className="text-xs font-medium uppercase tracking-wider text-espresso/50">Original WhatsApp message</div>
              <div className="mt-2 whitespace-pre-line rounded-xl bg-warm-dough p-4 text-sm text-espresso">
                "{message.body}"
              </div>
            </div>

            {message.parseAttempted && (
              <div className="mt-4">
                <div className="text-sm text-espresso/60">AI couldn't parse this message</div>
                <p className="mt-1 text-xs italic text-espresso/50">
                  "{message.parseError ?? 'Needs a human to decide what to do'}"
                </p>
              </div>
            )}

            <div className="mt-6 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => setOrderDrawerOpen(true)}
                className="min-h-12 rounded-lg bg-brick-oven px-4 text-sm font-medium text-white"
              >
                Create order from this message →
              </button>

              {confirmResolve ? (
                <div className="rounded-xl border border-espresso/15 bg-warm-dough/40 p-3">
                  <p className="text-sm text-espresso">
                    Mark as resolved? This message won't appear in your review queue.
                  </p>
                  <div className="mt-2 flex items-center gap-3">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={markResolved}
                      className="rounded-lg bg-brick-oven px-3 py-1.5 text-xs font-medium text-white disabled:opacity-60"
                    >
                      {busy ? 'Resolving...' : 'Yes, resolve'}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmResolve(false)}
                      className="text-xs text-espresso/50 hover:text-espresso"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmResolve(true)}
                  className="min-h-11 text-sm text-espresso/60 hover:text-espresso"
                >
                  Mark as resolved — no order needed
                </button>
              )}
            </div>
          </>
        )}
      </div>

      <NewOrderDrawer
        open={orderDrawerOpen}
        prefillClientId={message?.clientId ?? undefined}
        prefillMessageBody={message?.body}
        onClose={() => setOrderDrawerOpen(false)}
        onCreated={async (order) => {
          setOrderDrawerOpen(false)
          // The message became an order — flip it to ORDER_CREATED and link
          // the new order, so it leaves the Needs review queue immediately
          // (the queue filters on status REVIEW_REQUIRED + parsedOrderId null).
          if (message) {
            try {
              await apiClient.post(`/api/whatsapp/messages/${message.id}/review`, {
                status: 'ORDER_CREATED',
                parsedOrderId: order?.id,
              })
            } catch {
              /* non-fatal — the order was still created */
            }
          }
          onChanged('Order created from message')
          onClose()
        }}
      />
    </>
  )
}

export default MessageDetailDrawer
