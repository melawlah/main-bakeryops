import { useState, useEffect } from 'react'
import { Share, X } from 'lucide-react'

// iOS Safari doesn't support beforeinstallprompt, so show manual
// "Add to Home Screen" instructions instead.
export default function IOSInstallBanner() {
  const [show, setShow] = useState(false)

  useEffect(() => {
    const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent)
    const isSafari = /safari/i.test(navigator.userAgent) && !/chrome|crios|fxios/i.test(navigator.userAgent)
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches
    const wasDismissed = localStorage.getItem('ios_install_dismissed')

    if (isIOS && isSafari && !isStandalone && !wasDismissed) {
      const t = setTimeout(() => setShow(true), 60 * 1000)
      return () => clearTimeout(t)
    }
  }, [])

  if (!show) return null

  return (
    <div className="fixed bottom-20 left-4 right-4 z-50 rounded-2xl bg-espresso p-4 text-white">
      <button
        onClick={() => {
          setShow(false)
          localStorage.setItem('ios_install_dismissed', 'true')
        }}
        className="absolute right-3 top-3 text-white/50 hover:text-white"
        aria-label="Dismiss"
      >
        <X className="h-4 w-4" />
      </button>
      <p className="mb-2 text-sm font-medium">Install BakeryOps on your iPhone</p>
      <div className="mb-2 flex items-start gap-2">
        <span className="text-xs text-white/60">1.</span>
        <p className="flex items-center gap-1 text-xs text-white/80">
          Tap the Share button
          <Share className="inline h-3 w-3" />
          at the bottom of Safari
        </p>
      </div>
      <div className="flex items-start gap-2">
        <span className="text-xs text-white/60">2.</span>
        <p className="text-xs text-white/80">
          Scroll down and tap <strong>"Add to Home Screen"</strong>
        </p>
      </div>
    </div>
  )
}
