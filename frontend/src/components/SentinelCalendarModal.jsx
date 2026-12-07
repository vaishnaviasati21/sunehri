import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CalendarDays, ChevronLeft, ChevronRight, Satellite, X } from 'lucide-react'
import {
  DEFAULT_REPLAY_DATE,
  LIVE_TODAY_DATE,
  QUICK_JUMP_DATES,
  computeSentinelWindow,
  formatUtcMsToIso,
  useDate,
} from '../context/DateContext.jsx'

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

function buildMonthGrid(year, monthIndex) {
  const firstDayUtc = Date.UTC(year, monthIndex, 1)
  const firstWeekday = new Date(firstDayUtc).getUTCDay()
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate()

  const cells = []
  for (let i = 0; i < firstWeekday; i++) {
    cells.push(null)
  }
  for (let day = 1; day <= daysInMonth; day++) {
    const iso = formatUtcMsToIso(Date.UTC(year, monthIndex, day))
    const win = computeSentinelWindow(iso)
    cells.push({
      iso,
      day,
      ...win,
    })
  }
  while (cells.length % 7 !== 0) {
    cells.push(null)
  }
  return cells
}

export function SentinelCalendarModal({ open, onClose }) {
  const { t } = useTranslation()
  const {
    selectedDate,
    setSelectedDate,
    mode,
    windowStart,
    windowEnd,
    satellitePassDate,
    dayInWindow,
  } = useDate()

  const [viewYear, setViewYear] = useState(() => Number(selectedDate.slice(0, 4)))
  const [viewMonth, setViewMonth] = useState(() => Number(selectedDate.slice(5, 7)) - 1)

  useEffect(() => {
    if (!open) return
    setViewYear(Number(selectedDate.slice(0, 4)))
    setViewMonth(Number(selectedDate.slice(5, 7)) - 1)
  }, [open, selectedDate])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  const cells = useMemo(() => buildMonthGrid(viewYear, viewMonth), [viewYear, viewMonth])
  const weekdays = t('calendar.weekdays', { returnObjects: true })
  const weekdayLabels = Array.isArray(weekdays) && weekdays.length === 7
    ? weekdays
    : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

  if (!open) return null

  const selectAndSyncMonth = (iso) => {
    setSelectedDate(iso)
    setViewYear(Number(iso.slice(0, 4)))
    setViewMonth(Number(iso.slice(5, 7)) - 1)
  }

  const prevMonth = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1)
      setViewMonth(11)
    } else {
      setViewMonth((m) => m - 1)
    }
  }

  const nextMonth = () => {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1)
      setViewMonth(0)
    } else {
      setViewMonth((m) => m + 1)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sentinel-calendar-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-[#D4CBB3] bg-[#FCF9F1] text-[#17281E] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="sunehri-dark-surface px-5 py-4 flex items-start justify-between gap-3 border-b border-[#D4CBB3]"
          style={{ backgroundColor: '#12301F', color: '#FFFFFF' }}
        >
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Satellite className="sunehri-dark-gold h-4 w-4 shrink-0" style={{ color: '#FDE047' }} aria-hidden="true" />
              <h2 id="sentinel-calendar-title" className="text-sm font-bold tracking-tight text-white">
                {t('calendar.title')}
              </h2>
            </div>
            <p className="sunehri-dark-muted mt-0.5 text-[11px] text-[#D1E7DD]">
              {t('calendar.subtitle')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('calendar.close')}
            className="h-8 w-8 rounded-lg flex items-center justify-center text-white/80 hover:text-white hover:bg-white/10 transition-colors shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          {/* Mode Switcher */}
          <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[#EFE8D5] border border-[#D8CEB4]">
            <button
              type="button"
              onClick={() => selectAndSyncMonth(DEFAULT_REPLAY_DATE)}
              style={
                mode === 'replay'
                  ? { backgroundColor: '#12301F', color: '#FFFFFF' }
                  : { color: '#284232' }
              }
              className="px-3 py-2 rounded-lg text-xs font-semibold transition-all text-center"
            >
              {t('calendar.modeReplay')}
            </button>
            <button
              type="button"
              onClick={() => selectAndSyncMonth(LIVE_TODAY_DATE)}
              style={
                mode === 'live'
                  ? { backgroundColor: '#12301F', color: '#FFFFFF' }
                  : { color: '#284232' }
              }
              className="px-3 py-2 rounded-lg text-xs font-semibold transition-all text-center"
            >
              {t('calendar.modeLive')}
            </button>
          </div>

          {/* Quick-Jump Chips */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold text-[#5A6B5E] mr-1">
              {t('calendar.quickJump')}
            </span>
            {QUICK_JUMP_DATES.map((iso) => {
              const isSelected = iso === selectedDate
              return (
                <button
                  key={iso}
                  type="button"
                  onClick={() => selectAndSyncMonth(iso)}
                  style={
                    isSelected
                      ? { backgroundColor: '#12301F', color: '#FFFFFF', borderColor: '#12301F' }
                      : { backgroundColor: '#FFFFFF', color: '#1A2E22', borderColor: '#CFC5AA' }
                  }
                  className="px-2.5 py-1 rounded-full border text-[11px] font-semibold transition-colors hover:border-[#D99A00]"
                >
                  {iso}
                </button>
              )
            })}
          </div>

          {/* Month Header */}
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={prevMonth}
              aria-label={t('calendar.prevMonth')}
              className="h-8 w-8 rounded-lg border border-[#D4CBB3] bg-white flex items-center justify-center text-[#1A2E22] hover:border-[#D99A00]"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <div className="flex items-center gap-2 text-sm font-bold text-[#17281E]">
              <CalendarDays className="h-4 w-4 text-[#B87D00]" aria-hidden="true" />
              <span>{MONTH_NAMES[viewMonth]} {viewYear}</span>
            </div>
            <button
              type="button"
              onClick={nextMonth}
              aria-label={t('calendar.nextMonth')}
              className="h-8 w-8 rounded-lg border border-[#D4CBB3] bg-white flex items-center justify-center text-[#1A2E22] hover:border-[#D99A00]"
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {/* Weekday Headers */}
          <div className="grid grid-cols-7 gap-y-1 text-center text-[10px] font-bold uppercase tracking-wider text-[#5A6B5E]">
            {weekdayLabels.map((w) => (
              <div key={w} className="py-1">{w}</div>
            ))}
          </div>

          {/* 5-Day Block Grouped Calendar Grid */}
          <div className="grid grid-cols-7 gap-y-1.5">
            {cells.map((cell, idx) => {
              if (!cell) {
                return <div key={`empty-${idx}`} className="h-11" />
              }

              const isSelected = cell.iso === selectedDate
              const inActiveWindow = cell.iso >= windowStart && cell.iso <= windowEnd
              const isPassDay = cell.dayInWindow === 1
              const colIdx = idx % 7

              const isBlockLeft = cell.dayInWindow === 1 || colIdx === 0
              const isBlockRight = cell.dayInWindow === 5 || colIdx === 6

              return (
                <button
                  key={cell.iso}
                  type="button"
                  onClick={() => setSelectedDate(cell.iso)}
                  aria-label={`${cell.iso} (Sentinel-2 Day ${cell.dayInWindow}/5)`}
                  aria-pressed={isSelected}
                  style={
                    isSelected
                      ? { backgroundColor: '#12301F', color: '#FFFFFF', borderColor: '#D99A00' }
                      : inActiveWindow
                        ? { backgroundColor: '#FDF4DC', color: '#17281E', borderColor: '#D99A00' }
                        : { backgroundColor: '#FFFFFF', color: '#17281E', borderColor: '#E5DEC9' }
                  }
                  className={[
                    'relative h-11 flex flex-col items-center justify-center text-xs transition-all border-y',
                    isBlockLeft ? 'border-l rounded-l-lg' : 'border-l-0',
                    isBlockRight ? 'border-r rounded-r-lg' : 'border-r-0',
                    inActiveWindow ? 'z-10 shadow-sm' : 'hover:bg-[#F5EFE0]',
                  ].join(' ')}
                >
                  <span className={`font-semibold leading-none ${isSelected ? 'text-white' : ''}`}>
                    {cell.day}
                  </span>
                  <span className="mt-0.5 flex items-center gap-0.5 h-3">
                    {isPassDay ? (
                      <Satellite
                        className="h-2.5 w-2.5"
                        style={{ color: isSelected ? '#F5C84C' : '#B87D00' }}
                        aria-hidden="true"
                      />
                    ) : (
                      <span
                        className="text-[9px] leading-none"
                        style={{ color: isSelected ? '#D1E7DD' : '#7A8A7E' }}
                      >
                        D{cell.dayInWindow}
                      </span>
                    )}
                  </span>
                </button>
              )
            })}
          </div>

          {/* Active 5-Day Satellite Window Banner */}
          <div className="rounded-xl border border-[#D99A00] bg-[#FDF6E2] p-3 space-y-1">
            <div className="flex items-center gap-1.5 text-xs font-bold text-[#12301F]">
              <Satellite className="h-3.5 w-3.5 text-[#B87D00] shrink-0" aria-hidden="true" />
              <span>
                {t('calendar.passBanner', {
                  pass: satellitePassDate,
                  start: windowStart,
                  end: windowEnd,
                  day: dayInWindow,
                })}
              </span>
            </div>
            <p className="text-[11px] leading-snug text-[#45564A]">
              {t('calendar.cadenceNote')}
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}
