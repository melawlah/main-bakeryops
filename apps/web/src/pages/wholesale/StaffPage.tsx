import { useState } from 'react'
import AppLayout from '../../components/layout/AppLayout'
import Toast from '../../components/ui/Toast'
import ScheduleTab from '../../components/staff/ScheduleTab'
import TimesheetsTab from '../../components/staff/TimesheetsTab'
import ClockTab from '../../components/staff/ClockTab'
import SOPsTab from '../../components/staff/SOPsTab'

type TabKey = 'schedule' | 'timesheets' | 'clock' | 'sops'

const TABS: { key: TabKey; label: string }[] = [
  { key: 'schedule', label: 'Schedule' },
  { key: 'timesheets', label: 'Timesheets' },
  { key: 'clock', label: 'Clock in/out' },
  { key: 'sops', label: 'SOPs' },
]

function StaffPage() {
  const [tab, setTab] = useState<TabKey>('schedule')
  const [toastMessage, setToastMessage] = useState<string | null>(null)

  return (
    <AppLayout>
      <div className="max-w-4xl p-6 md:p-8">
        <div className="flex gap-6 overflow-x-auto border-b border-espresso/10">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`shrink-0 whitespace-nowrap border-b-2 pb-3 text-sm ${
                tab === t.key
                  ? 'border-brick-oven font-medium text-espresso'
                  : 'border-transparent text-espresso/40 hover:text-espresso/70'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="mt-6">
          {tab === 'schedule' && <ScheduleTab onToast={setToastMessage} />}
          {tab === 'timesheets' && <TimesheetsTab />}
          {tab === 'clock' && <ClockTab onToast={setToastMessage} />}
          {tab === 'sops' && <SOPsTab onToast={setToastMessage} />}
        </div>
      </div>

      <Toast message={toastMessage} onDismiss={() => setToastMessage(null)} />
    </AppLayout>
  )
}

export default StaffPage
