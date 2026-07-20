import type { ReactNode } from 'react'
import Sidebar from './Sidebar'
import BottomTabBar from './BottomTabBar'

function AppLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-screen bg-flour-white">
      <Sidebar />
      {/* Mobile: clear the fixed bottom tab bar (4rem) + the home-indicator
          inset, and pad the top for the notch. Desktop: no bottom bar. */}
      <main className="flex-1 overflow-auto pt-[env(safe-area-inset-top)] pb-[calc(4rem+env(safe-area-inset-bottom))] md:pt-0 md:pb-0">
        {children}
      </main>
      <BottomTabBar />
    </div>
  )
}

export default AppLayout
