import { useEffect } from 'react'

interface ToastProps {
  message: string | null
  onDismiss: () => void
}

function Toast({ message, onDismiss }: ToastProps) {
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(onDismiss, 3000)
    return () => clearTimeout(timer)
  }, [message, onDismiss])

  if (!message) return null

  return (
    <div className="fixed inset-x-0 bottom-20 z-50 flex justify-center px-4 md:inset-x-auto md:bottom-6 md:right-6 md:justify-end md:px-0">
      <div className="rounded-lg bg-espresso px-4 py-3 text-sm text-white">{message}</div>
    </div>
  )
}

export default Toast
