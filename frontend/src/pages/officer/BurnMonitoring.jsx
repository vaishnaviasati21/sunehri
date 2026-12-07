import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, Calendar, CheckCircle2, ChevronLeft, ChevronRight, Clock, Flame, Users } from 'lucide-react'
import { SunehriShell } from '../../components/layout/SunehriShell.jsx'
import { FormulaTooltip } from '../../components/FormulaTooltip.jsx'
import { PageGuideHelp } from '../../components/PageGuideHelp.jsx'
import { SatelliteMap } from '../../components/map/SatelliteMap.jsx'
import { ConfidenceBadge, StatusChip } from '../../components/ui/Badges.jsx'
import { EmptyState, ErrorBanner, Skeleton } from '../../components/ui/Feedback.jsx'
import { Card, KpiCard } from '../../components/ui/Primitives.jsx'
import { api } from '../../lib/api.js'
import { useDate } from '../../context/DateContext.jsx'
import { useEnumLabel } from '../../lib/enums.js'
import { formatDate, formatNumber } from '../../lib/format.js'

const PAGE_SIZE = 20

export default function BurnMonitoring() {
  const { t } = useTranslation()
  const enumLabel = useEnumLabel()
  const qc = useQueryClient()
  const [confidence, setConfidence] = useState('')
  const [reviewFilter, setReviewFilter] = useState('')
  const [district, setDistrict] = useState('')
  const [page, setPage] = useState(0)
  const [selectedEventId, setSelectedEventId] = useState(null)
  const [notes, setNotes] = useState('')
  const [showMore, setShowMore] = useState(false)
  const [toast, setToast] = useState('')
  const [actionErr, setActionErr] = useState(null)
  const { selectedDate } = useDate()

  const summaryQ = useQuery({
    queryKey: ['burn-summary', selectedDate],
    queryFn: () => api.burnSummary({ as_of: selectedDate }),
  })
  const geoQ = useQuery({
    queryKey: ['burn-villages-geo', district, selectedDate],
    queryFn: () => api.villagesGeoJson({ district: district || undefined, as_of: selectedDate }),
  })
  const eventsQ = useQuery({
    queryKey: ['burn-events', confidence, reviewFilter, page, selectedDate],
    queryFn: () =>
      api.burnEvents({
        confidence: confidence || undefined,
        review_status: reviewFilter || undefined,
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
        as_of: selectedDate,
      }),
  })
  const mapEventsQ = useQuery({
    queryKey: ['burn-events-map', confidence, reviewFilter, selectedDate],
    queryFn: () =>
      api.burnEvents({
        confidence: confidence || undefined,
        review_status: reviewFilter || undefined,
        limit: 1500,
        offset: 0,
        as_of: selectedDate,
      }),
  })

  const reviewMut = useMutation({
    mutationFn: ({ id, status, review_notes }) => api.reviewBurnEvent(id, status, review_notes),
    onSuccess: () => {
      setActionErr(null)
      setNotes('')
      setToast(t('burn.reviewSaved'))
      setTimeout(() => setToast(''), 2500)
      qc.invalidateQueries({ queryKey: ['burn-events'] })
      qc.invalidateQueries({ queryKey: ['burn-events-map'] })
      qc.invalidateQueries({ queryKey: ['burn-summary'] })
    },
    onError: (e) => setActionErr(e),
  })

  const villageNames = Object.fromEntries(
    (geoQ.data?.features || []).map((f) => [f.properties.village_id, f.properties.village_name])
  )

  const filterByDistrict = (list) =>
    district
      ? list.filter((ev) =>
          district === 'Sangrur'
            ? String(ev.village_id).startsWith('PB-SNG')
            : String(ev.village_id).startsWith('PB-TTN')
        )
      : list

  const rawEvents = eventsQ.data || []
  const events = filterByDistrict(rawEvents)
  const mapEvents = filterByDistrict(mapEventsQ.data || rawEvents)

  const activeEvent =
    mapEvents.find((e) => e.event_id === selectedEventId) ||
    events.find((e) => e.event_id === selectedEventId) ||
    events[0] ||
    null
  const sum = summaryQ.data

  const isAnomaly = (ev) =>
    (ev.confidence !== 'LOW' && (Number(ev.evidence?.fire_points || 0) === 0 || Number(ev.evidence?.burn_area_ha || 0) > 200)) ||
    String(ev.detected_on || '').startsWith('2026')

  return (
    <SunehriShell
      provenanceKey="topbar.provenanceBurns"
      districtFilter={district}
      onDistrictChange={(v) => {
        setDistrict(v)
        setPage(0)
      }}
      confidenceFilter={confidence}
      onConfidenceChange={(v) => {
        setConfidence(v)
        setPage(0)
      }}
    >
      {(eventsQ.error || actionErr) && (
        <ErrorBanner error={actionErr || eventsQ.error} onRetry={eventsQ.refetch} />
      )}
      <PageGuideHelp pageKey="burn" />

      {toast && (
        <div className="rounded-xl border border-[#1E4D33] bg-[#163826] px-4 py-2 text-xs font-semibold text-white flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          <span>{toast}</span>
        </div>
      )}

      {/* Top KPI Strip (short non-truncated labels) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <KpiCard
          icon={Calendar}
          tone="green"
          value={sum ? formatNumber(sum.total_events) : <Skeleton className="h-6 w-12" />}
          label={
            <span className="inline-flex items-center gap-1">
              <span>{t('burn.totalEvents')}</span>
              <FormulaTooltip
                title={t('formula.burnTitle')}
                formula={t('formula.burnExpr')}
                inputs={[
                  { label: 'Total', value: sum ? formatNumber(sum.total_events) : '—' },
                  { label: 'Pending', value: sum ? formatNumber(sum.by_review_status?.pending || 0) : '—' },
                ]}
                sourceTag="Real NASA FIRMS detections (Sangrur & Tarn Taran) + Sentinel-2 L2A dNBR"
              />
            </span>
          }
        />
        <KpiCard icon={AlertTriangle} tone="amber" value={sum ? formatNumber(sum.by_confidence?.HIGH || 0) : <Skeleton className="h-6 w-12" />} label={enumLabel('confidence', 'HIGH')} />
        <KpiCard icon={Flame} tone="orange" value={sum ? formatNumber(sum.by_confidence?.MEDIUM || 0) : <Skeleton className="h-6 w-12" />} label={enumLabel('confidence', 'MEDIUM')} />
        <KpiCard icon={Clock} tone="blue" value={sum ? formatNumber(sum.by_review_status?.pending || 0) : <Skeleton className="h-6 w-12" />} label={enumLabel('reviewStatus', 'pending')} />
        <KpiCard icon={Users} tone="green" value={sum ? formatNumber(sum.by_review_status?.field_team_dispatched || 0) : <Skeleton className="h-6 w-12" />} label={t('burn.teamDispatched')} />

        <div className="glass-panel p-3 flex flex-col justify-center gap-1.5 text-xs">
          <label htmlFor="burn-rev-select" className="text-[11px] text-[var(--text-muted)]">{t('burn.reviewLabel')}</label>
          <select
            id="burn-rev-select"
            value={reviewFilter}
            onChange={(e) => {
              setReviewFilter(e.target.value)
              setPage(0)
            }}
            className="bg-[var(--bg-subcard)] rounded-lg border border-[var(--border-pill)] px-2 py-1 font-semibold text-[var(--accent-amber)] focus:outline-none"
          >
            <option value="">{t('common.all')}</option>
            <option value="pending">{enumLabel('reviewStatus', 'pending')}</option>
            <option value="field_team_dispatched">{enumLabel('reviewStatus', 'field_team_dispatched')}</option>
            <option value="reviewed_controlled">{enumLabel('reviewStatus', 'reviewed_controlled')}</option>
            <option value="flagged">{enumLabel('reviewStatus', 'flagged')}</option>
            <option value="false_positive">{enumLabel('reviewStatus', 'false_positive')}</option>
          </select>
        </div>
      </div>

      {/* Main 12-Col Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
        {/* Left 8 Cols: Map + Observation Feed */}
        <div className="lg:col-span-8 space-y-3.5">
          <Card title={t('burn.mapTitle')}>
            <SatelliteMap
              mode="burn"
              geojson={geoQ.data}
              burnEvents={mapEvents}
              selectedBurnEventId={selectedEventId}
              onSelectBurnEvent={(eventId) => setSelectedEventId(eventId)}
              heightClass="h-[320px]"
            />
            <div className="flex flex-wrap items-center justify-between gap-3 text-[11px] text-[var(--text-secondary)]">
              <div className="flex flex-wrap items-center gap-4">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#DC2626] ring-2 ring-[#DC2626]/35" /> Confirmed Burn (High FIRMS + dNBR)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#D97706]" /> Suspected / Under Review
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#94A3B8]" /> No Burn / Clear
                </span>
              </div>
              <span className="tabular-nums text-[var(--text-muted)]">
                {formatNumber(mapEvents.length)} alerts as of {selectedDate}
              </span>
            </div>
          </Card>

          <Card title={t('burn.feedTitle')}>
            {eventsQ.isLoading ? (
              <Skeleton className="h-48" />
            ) : events.length === 0 ? (
              <EmptyState title={t('burn.noEventsEmpty')} />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)]">
                      <th className="py-2 font-medium">{t('burn.colVillage')}</th>
                      <th className="py-2 font-medium">{t('burn.colDetectedDate')}</th>
                      <th className="py-2 font-medium">{t('burn.colConfidence')}</th>
                      <th className="py-2 font-medium">{t('burn.colEvidence')}</th>
                      <th className="py-2 font-medium text-right">{t('burn.colReviewStatus')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]/50">
                    {events.map((ev) => {
                      const isSel = activeEvent?.event_id === ev.event_id
                      return (
                        <tr
                          key={ev.event_id}
                          onClick={() => setSelectedEventId(ev.event_id)}
                          className={`cursor-pointer transition-colors ${
                            isSel
                              ? 'sunehri-row-selected bg-[#12301F] ring-1 ring-inset ring-[var(--accent-green)]'
                              : 'hover:bg-[#14241D]/60'
                          }`}
                        >
                          <td className="py-2 font-semibold text-white">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span>{villageNames[ev.village_id] || ev.village_id}</span>
                              {isAnomaly(ev) && (
                                <span className="rounded-full bg-[#3A2510] border border-[#F5B301]/40 px-1.5 py-0.5 text-[9px] font-semibold text-[#FCD34D]">
                                  {t('common.checkData')}
                                </span>
                              )}
                            </div>
                            <div className="sunehri-row-muted text-[10px] text-[var(--text-muted)] font-normal">{ev.village_id}</div>
                          </td>
                          <td className="py-2 tabular-nums text-[var(--text-secondary)] whitespace-nowrap">
                            {formatDate(ev.detected_on)}
                          </td>
                          <td className="py-2 whitespace-nowrap">
                            <StatusChip status={ev.confidence} />
                          </td>
                          <td className="py-2 tabular-nums text-[var(--text-secondary)] whitespace-nowrap">
                            {t('burn.evidencePtsHa', {
                              pts: ev.evidence?.fire_points ?? 0,
                              ha: ev.evidence?.burn_area_ha ?? 0,
                            })}
                          </td>
                          <td className="py-2 text-right whitespace-nowrap">
                            <StatusChip status={ev.review_status} />
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                disabled={page === 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subcard)] px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                <span>{t('common.previous')}</span>
              </button>
              <span className="text-xs text-[var(--text-muted)] tabular-nums">{t('common.page', { page: page + 1 })}</span>
              <button
                type="button"
                disabled={rawEvents.length < PAGE_SIZE}
                onClick={() => setPage((p) => p + 1)}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subcard)] px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
              >
                <span>{t('common.next')}</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </Card>
        </div>

        {/* Right 4 Cols: Plain-language Evidence & 3 Big Officer Actions */}
        <Card className="lg:col-span-4" title={t('burn.reviewPanelTitle')}>
          {!activeEvent ? (
            <EmptyState title={t('burn.selectEventEmpty')} />
          ) : (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <div className="text-sm font-bold text-white">
                  {villageNames[activeEvent.village_id] || activeEvent.village_id}
                </div>
                <div className="text-xs text-[var(--text-muted)] flex flex-wrap items-center gap-2">
                  <span>{formatDate(activeEvent.detected_on)} · {activeEvent.source || t('burn.defaultSource')}</span>
                  {String(activeEvent.detected_on || '').startsWith('2026') && (
                    <span className="rounded-full bg-[#3A2510] border border-[#F5B301]/40 px-2 py-0.5 text-[10px] font-semibold text-[#FCD34D]">
                      {t('common.outsideSeason')}
                    </span>
                  )}
                </div>
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subcard)] p-3 text-xs text-[var(--text-primary)] leading-relaxed">
                  {t('burn.plainSummary', {
                    pts: activeEvent.evidence?.fire_points ?? 0,
                    ha: activeEvent.evidence?.burn_area_ha ?? 0,
                    conf: enumLabel('confidence', activeEvent.confidence),
                  })}
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <ConfidenceBadge tag={activeEvent.confidence} showPrefix />
                  <StatusChip status={activeEvent.review_status} />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="burn-review-notes" className="font-semibold text-[var(--text-primary)]">
                    {t('burn.reviewNotesLabel')}
                  </label>
                  <span className="text-[10px] tabular-nums text-[var(--text-muted)]">{notes.length}/1000</span>
                </div>
                <textarea
                  id="burn-review-notes"
                  rows={3}
                  maxLength={1000}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={t('burn.reviewNotesPlaceholder')}
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subcard)] p-3 text-xs text-white placeholder-[var(--text-muted)] focus:border-[var(--accent-green)] focus:outline-none"
                />
              </div>

              {/* 3 Big Action Buttons */}
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={reviewMut.isPending}
                  onClick={() => reviewMut.mutate({ id: activeEvent.event_id, status: 'field_team_dispatched', review_notes: notes })}
                  className="w-full rounded-xl bg-[#F5B301] hover:brightness-95 py-2.5 text-xs font-extrabold text-[#161204] disabled:opacity-60"
                >
                  {t('burn.btnDispatchTeam')}
                </button>
                <button
                  type="button"
                  disabled={reviewMut.isPending}
                  onClick={() => reviewMut.mutate({ id: activeEvent.event_id, status: 'reviewed_controlled', review_notes: notes })}
                  className="w-full rounded-xl bg-[var(--accent-green)] hover:bg-[#16A34A] py-2.5 text-xs font-extrabold text-[#07150D] disabled:opacity-60"
                >
                  {t('burn.btnMarkControlled')}
                </button>
                <button
                  type="button"
                  disabled={reviewMut.isPending}
                  onClick={() => reviewMut.mutate({ id: activeEvent.event_id, status: 'false_positive', review_notes: notes })}
                  className="w-full rounded-xl border border-[var(--border-pill)] bg-[var(--bg-subcard)] hover:bg-[#162920] py-2.5 text-xs font-bold text-white disabled:opacity-60"
                >
                  {t('burn.btnFalseAlarm')}
                </button>

                <button
                  type="button"
                  onClick={() => setShowMore((v) => !v)}
                  className="w-full text-center text-[11px] text-[var(--text-muted)] hover:text-white pt-1"
                >
                  {t('burn.moreActions')} ▾
                </button>

                {showMore && (
                  <button
                    type="button"
                    disabled={reviewMut.isPending}
                    onClick={() => reviewMut.mutate({ id: activeEvent.event_id, status: 'flagged', review_notes: notes })}
                    className="w-full rounded-xl border border-[#EF4444]/40 bg-[#3A1616] py-2 text-xs font-bold text-[#FCA5A5]"
                  >
                    {enumLabel('reviewStatus', 'flagged')}
                  </button>
                )}
              </div>
            </div>
          )}
        </Card>
      </div>
    </SunehriShell>
  )
}
