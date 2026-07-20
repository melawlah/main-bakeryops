import { WifiOff } from 'lucide-react'

export default function OfflinePage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-flour-white px-4">
      <WifiOff className="mb-4 h-12 w-12 text-espresso/20" />
      <h1 className="mb-2 font-display text-2xl text-espresso">You're offline</h1>
      <p className="mb-6 max-w-xs text-center text-sm text-espresso/50">
        BakeryOps needs a connection to load fresh data. Check your internet and try again.
      </p>
      <button
        onClick={() => window.location.reload()}
        className="rounded-xl bg-brick-oven px-6 py-3 text-sm font-medium text-white"
      >
        Try again
      </button>
    </main>
  )
}
