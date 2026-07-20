import { useState, useEffect } from 'react'
import { Download, X } from 'lucide-react'

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

// Android/desktop Chrome install prompt (fired via beforeinstallprompt). iOS
// uses IOSInstallBanner instead (Safari doesn't support this event).
export default function InstallPrompt() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null)
  const [showPrompt, setShowPrompt] = useState(false)
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    if (localStorage.getItem('pwa_install_dismissed')) return
    if (window.matchMedia('(display-mode: standalone)').matches) return

    const handler = (e: Event) => {
      e.preventDefault()
      setDeferredPrompt(e as BeforeInstallPromptEvent)
      // Wait ~30s so we don't interrupt the first interaction.
      setTimeout(() => setShowPrompt(true), 30 * 1000)
    }
    window.addEventListener('beforeinstallprompt', handler)
    return () => window.removeEventListener('beforeinstallprompt', handler)
  }, [])

  async function handleInstall() {
    if (!deferredPrompt) return
    await deferredPrompt.prompt()
    const { outcome } = await deferredPrompt.userChoice
    if (outcome === 'accepted') setShowPrompt(false)
    setDeferredPrompt(null)
  }

  function handleDismiss() {
    setShowPrompt(false)
    setDismissed(true)
    localStorage.setItem('pwa_install_dismissed', 'true')
  }

  if (!showPrompt || dismissed) return null

  return (
    <div className="fixed bottom-20 left-4 right-4 z-50 rounded-2xl bg-espresso p-4 text-white shadow-lg md:bottom-6 md:left-auto md:right-6 md:w-80">
      <button
        onClick={handleDismiss}
        className="absolute right-3 top-3 text-white/50 hover:text-white"
        aria-label="Dismiss"
      >
        <X className="h-4 w-4" />
      </button>
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-brick-oven">
          <Download className="h-5 w-5 text-white" />
        </div>
        <div className="flex-1 pr-4">
          <p className="mb-1 text-sm font-medium">Install BakeryOps</p>
          <p className="mb-3 text-xs text-white/60">
            Add to your home screen for the best experience and push notifications
          </p>
          <button onClick={handleInstall} className="w-full rounded-lg bg-white px-4 py-2 text-xs font-medium text-espresso">
            Install app
          </button>
        </div>
      </div>
    </div>
  )
}
