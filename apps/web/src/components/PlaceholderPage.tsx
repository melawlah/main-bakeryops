import AppLayout from './layout/AppLayout'

function PlaceholderPage({ title }: { title: string }) {
  return (
    <AppLayout>
      <div className="p-6 md:p-8">
        <h1 className="font-display text-3xl text-espresso">{title}</h1>
        <p className="mt-2 text-espresso/50">Coming soon — this page is under construction</p>
      </div>
    </AppLayout>
  )
}

export default PlaceholderPage
