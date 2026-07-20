import { Store, Package } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { PortalVariant } from '@bakeryops/shared'
import { portals } from '../data/portals'
import PortalCard from '../components/PortalCard'

const portalIcons: Record<PortalVariant, React.ComponentType<{ className?: string }>> = {
  retail: Store,
  wholesale: Package,
}

function HomePage() {
  return (
    <main className="min-h-screen bg-flour-white px-5 py-12 font-sans md:px-12 md:py-20">
      {/* Centered — homepage only; every other page is left aligned. */}
      <div className="text-center">
        <h1 className="font-display text-4xl text-espresso md:text-6xl">bakeryops</h1>
        <p className="mt-2 text-sm text-espresso/50">Operations for serious bakers</p>
      </div>

      <div className="mx-auto mt-16 grid max-w-2xl grid-cols-1 gap-4 md:grid-cols-2">
        {portals.map((portal) => (
          <Link key={portal.id} to={portal.href} className="block">
            <PortalCard
              variant={portal.variant}
              title={portal.title}
              description={portal.description}
              icon={portalIcons[portal.variant]}
            />
          </Link>
        ))}
      </div>

      <p className="mt-10 text-center text-xs text-espresso/40">
        Select your portal to continue to sign in
      </p>
    </main>
  )
}

export default HomePage
