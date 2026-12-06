import { createContext, useCallback, useContext, useMemo, useState } from 'react'

function getLocalTodayIso() {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export const DEFAULT_REPLAY_DATE = '2025-10-22'
export const LIVE_TODAY_DATE = getLocalTodayIso()
export const SENTINEL_EPOCH_ISO = '2025-06-01'
export const SENTINEL_CADENCE_DAYS = 5

export const QUICK_JUMP_DATES = [
  '2025-10-15',
  '2025-10-22',
  '2025-11-05',
  LIVE_TODAY_DATE,
]

function parseIsoUtcMs(iso) {
  const [y, m, d] = String(iso).split('-').map(Number)
  return Date.UTC(y, (m || 1) - 1, d || 1)
}

export function formatUtcMsToIso(ms) {
  const dt = new Date(ms)
  const y = dt.getUTCFullYear()
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0')
  const d = String(dt.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function addDaysIso(iso, deltaDays) {
  const ms = parseIsoUtcMs(iso) + deltaDays * 86_400_000
  return formatUtcMsToIso(ms)
}

/**
 * Compute the enclosing 5-day Sentinel-2 revisit block anchored at 2025-06-01.
 * Matches backend `compute_observation_window` identically.
 */
export function computeSentinelWindow(isoDate) {
  const targetIso = isoDate || DEFAULT_REPLAY_DATE
  const epochMs = parseIsoUtcMs(SENTINEL_EPOCH_ISO)
  const targetMs = parseIsoUtcMs(targetIso)
  const deltaDays = Math.floor((targetMs - epochMs) / 86_400_000)
  const offset = ((deltaDays % SENTINEL_CADENCE_DAYS) + SENTINEL_CADENCE_DAYS) % SENTINEL_CADENCE_DAYS
  const windowStart = addDaysIso(targetIso, -offset)
  const windowEnd = addDaysIso(windowStart, SENTINEL_CADENCE_DAYS - 1)
  return {
    windowStart,
    windowEnd,
    satellitePassDate: windowStart,
    dayInWindow: offset + 1,
    cadenceDays: SENTINEL_CADENCE_DAYS,
  }
}

const STORAGE_KEY = 'sunehri_selected_date'

function readInitialDate() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved && /^\d{4}-\d{2}-\d{2}$/.test(saved)) {
      return saved
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_REPLAY_DATE
}

const DateContext = createContext(null)

export function DateProvider({ children }) {
  const [selectedDate, setSelectedDateState] = useState(readInitialDate)

  const setSelectedDate = useCallback((nextDate) => {
    if (!nextDate || !/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) return
    setSelectedDateState(nextDate)
    try {
      localStorage.setItem(STORAGE_KEY, nextDate)
    } catch {
      // ignore storage errors
    }
  }, [])

  const toggleLiveReplay = useCallback(() => {
    setSelectedDate(selectedDate === LIVE_TODAY_DATE ? DEFAULT_REPLAY_DATE : LIVE_TODAY_DATE)
  }, [selectedDate, setSelectedDate])

  const windowInfo = useMemo(() => computeSentinelWindow(selectedDate), [selectedDate])
  const isLiveToday = selectedDate === LIVE_TODAY_DATE
  const mode = selectedDate >= '2026-01-01' ? 'live' : 'replay'

  const value = useMemo(
    () => ({
      selectedDate,
      setSelectedDate,
      toggleLiveReplay,
      isLiveToday,
      mode,
      ...windowInfo,
    }),
    [selectedDate, setSelectedDate, toggleLiveReplay, isLiveToday, mode, windowInfo]
  )

  return <DateContext.Provider value={value}>{children}</DateContext.Provider>
}

export function useDate() {
  const ctx = useContext(DateContext)
  if (!ctx) {
    throw new Error('useDate must be used within DateProvider')
  }
  return ctx
}
