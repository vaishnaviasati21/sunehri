import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { SunehriShell } from '../../components/layout/SunehriShell.jsx'
import { FormulaTooltip } from '../../components/FormulaTooltip.jsx'
import { PageGuideHelp } from '../../components/PageGuideHelp.jsx'
import { VoiceSummaryPlayer } from '../../components/VoiceSummaryPlayer.jsx'
import { SatelliteMap } from '../../components/map/SatelliteMap.jsx'
import { StatusChip } from '../../components/ui/Badges.jsx'
import { EmptyState, ErrorBanner, Skeleton } from '../../components/ui/Feedback.jsx'
import { Accordion, Card, StageTracker } from '../../components/ui/Primitives.jsx'
import { api } from '../../lib/api.js'
import { useDate } from '../../context/DateContext.jsx'
import { useEnumLabel } from '../../lib/enums.js'
import { formatDate, formatINR, formatNumber, formatTonnes } from '../../lib/format.js'
import { buildMatchesVoiceSummary } from '../../lib/voiceSummaries.js'

const STAGE_NEXT = {
  assigned: 'baled',
  baled: 'in_transit',
  in_transit: 'delivered',
}

export default function MatchOperations() {
  const { t, i18n } = useTranslation()
  const enumLabel = useEnumLabel()
  const qc = useQueryClient()
  const [statusFilter, setStatusFilter] = useState('')
  const [showSample, setShowSample] = useState(false)
  const [selectedId, setSelectedId] = useState(null)
  const [cancelTarget, setCancelTarget] = useState(null)
  const [actionErr, setActionErr] = useState(null)
  const { selectedDate, mode } = useDate()

  const summaryQ = useQuery({ queryKey: ['matches-summary'], queryFn: api.matchesSummary })
  const matchesQ = useQuery({
    queryKey: ['matches', statusFilter, selectedDate],
    queryFn: () => api.matches({ status: statusFilter || undefined, limit: 100, as_of: selectedDate }),
  })
  const buyersQ = useQuery({ queryKey: ['buyers'], queryFn: () => api.buyers() })
  const capQ = useQuery({ queryKey: ['buyers-capacity'], queryFn: api.buyersCapacity })
  const geoQ = useQuery({
    queryKey: ['match-villages-geo', selectedDate],
    queryFn: () => api.villagesGeoJson({ as_of: selectedDate }),
  })

  const invalidateAll = () => {
    setActionErr(null)
    qc.invalidateQueries({ queryKey: ['matches'] })
    qc.invalidateQueries({ queryKey: ['matches-summary'] })
    qc.invalidateQueries({ queryKey: ['buyers-capacity'] })
  }

  const confirmMut = useMutation({
    mutationFn: (id) => api.confirmMatch(id),
    onSuccess: invalidateAll,
    onError: (e) => setActionErr(e),
  })
  const cancelMut = useMutation({
    mutationFn: (id) => api.cancelMatch(id),
    onSuccess: () => {
      setCancelTarget(null)
      invalidateAll()
    },
    onError: (e) => setActionErr(e),
  })
  const stageMut = useMutation({
    mutationFn: ({ id, stage }) => api.updateMatchStage(id, stage),
    onSuccess: invalidateAll,
    onError: (e) => setActionErr(e),
  })

  const sum = summaryQ.data
  const rawMatches = matchesQ.data || []
  const matches = showSample
    ? rawMatches
    : rawMatches.filter((m) => !String(m.buyer?.name || '').toLowerCase().startsWith('sample'))
  const activeMatch = selectedId ? matches.find((m) => m.match_id === selectedId) || null : null

  const buyers = buyersQ.data || []
  const buyerById = Object.fromEntries(buyers.map((b) => [b.id, b]))
  const villageCoords = Object.fromEntries(
    (geoQ.data?.features || [])
      .filter((f) => Array.isArray(f.geometry?.coordinates))
      .map((f) => [f.properties.village_id, f.geometry.coordinates])
  )
  const villageNames = Object.fromEntries(
    (geoQ.data?.features || []).map((f) => [f.properties.village_id, f.properties.village_name])
  )

  const mapPoints = [
    ...buyers
      .filter((b) => Array.isArray(b.location?.coordinates))
      .map((b) => ({
        lon: b.location.coordinates[0],
        lat: b.location.coordinates[1],
        color: '#22C55E',
        radius: 7,
        label: b.name,
      })),
    ...(activeMatch && villageCoords[activeMatch.village_id]
      ? [
          {
            lon: villageCoords[activeMatch.village_id][0],
            lat: villageCoords[activeMatch.village_id][1],
            color: '#F5B301',
            radius: 7,
            label: villageNames[activeMatch.village_id] || activeMatch.village_id,
          },
        ]
      : []),
  ]

  const routes = matches
    .filter((m) => m.status !== 'CANCELLED' && villageCoords[m.village_id] && buyerById[m.buyer?.id]?.location?.coordinates)
    .slice(0, 20)
    .map((m) => ({
      from: villageCoords[m.village_id],
      to: buyerById[m.buyer?.id].location.coordinates,
    }))

  return (
    <SunehriShell provenanceKey="topbar.provenanceOptimizer">
      {(matchesQ.error || actionErr) && (
        <ErrorBanner error={actionErr || matchesQ.error} onRetry={matchesQ.refetch} />
      )}
      <PageGuideHelp pageKey="exchange" />

      {/* Summary & Status Filter */}
      <div className="glass-panel px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subcard)] px-3 py-1.5 font-semibold">
            {t('exchange.totalMatches')}{' '}
            <strong className="text-[var(--accent-green-bright)] tabular-nums">{sum ? formatNumber(sum.total_matches) : '—'}</strong>
          </span>
          <span className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subcard)] px-3 py-1.5 font-semibold inline-flex items-center gap-1.5">
            {t('exchange.matchedTonnes')}{' '}
            <strong className="text-[var(--accent-green-bright)] tabular-nums">
              {sum ? formatTonnes(sum.total_tonnes) : '—'} {t('common.estShort')}
            </strong>
            <FormulaTooltip
              title={t('formula.economicsTitle')}
              formula={t('formula.economicsExpr')}
              inputs={[
                { label: 'Matches', value: sum ? formatNumber(sum.total_matches) : '—' },
                { label: 'Tonnes', value: sum ? formatTonnes(sum.total_tonnes) : '—' },
              ]}
              sourceTag="Simulated logistics & plant-match economics (derived from village residue forecasts)"
            />
          </span>
        </div>

        <div className="flex items-center gap-3 text-xs">
          <label className="inline-flex items-center gap-1.5 text-[var(--text-muted)] cursor-pointer">
            <input
              type="checkbox"
              checked={showSample}
              onChange={(e) => setShowSample(e.target.checked)}
              className="accent-[#22C55E]"
            />
            <span>{t('common.showSampleData')}</span>
          </label>
          <label htmlFor="match-status-filter" className="text-[var(--text-muted)]">{t('exchange.statusLabel')}</label>
          <select
            id="match-status-filter"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-8 rounded-full border border-[var(--border-pill)] bg-[var(--bg-subcard)] px-3 text-xs text-white focus:outline-none"
          >
            <option value="">{t('common.all')}</option>
            <option value="PROPOSED">{enumLabel('matchStatus', 'PROPOSED')}</option>
            <option value="CONFIRMED">{enumLabel('matchStatus', 'CONFIRMED')}</option>
            <option value="COMPLETED">{enumLabel('matchStatus', 'COMPLETED')}</option>
            <option value="CANCELLED">{enumLabel('matchStatus', 'CANCELLED')}</option>
          </select>
        </div>
      </div>

      {/* Main 12-Col Grid */}
      {(sum || matches.length > 0) && (
        <VoiceSummaryPlayer
          title={t('voice.matchesTitle')}
          text={buildMatchesVoiceSummary({
            sum,
            matches,
            selectedDate,
            mode,
            lang: i18n.language,
          })}
          selectedDate={selectedDate}
        />
      )}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
        {/* Left 7 cols: Match Cards */}
        <Card className="lg:col-span-7" title={t('exchange.activeMatchesTitle')}>
          {matchesQ.isLoading ? (
            <Skeleton className="h-64" />
          ) : matches.length === 0 ? (
            <EmptyState title={t('exchange.noMatchesEmpty')} />
          ) : (
            <div className="space-y-2.5 max-h-[540px] overflow-y-auto pr-1">
              {matches.map((m) => {
                const isSel = activeMatch?.match_id === m.match_id
                const nextStage = STAGE_NEXT[m.fulfilment_stage]
                const buyerName = m.buyer?.name || m.buyer?.id || '—'
                const vName = villageNames[m.village_id] || m.village_id
                return (
                  <div
                    key={m.match_id}
                    onClick={() => setSelectedId(m.match_id)}
                    className={`cursor-pointer rounded-xl border p-3.5 transition-colors space-y-2 ${
                      isSel
                        ? 'bg-[#163D27]/55 border-[var(--accent-green)]'
                        : 'bg-[var(--bg-subcard)] border-[var(--border-subtle)] hover:border-[var(--border-pill)]'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold text-white">
                          {t('exchange.matchRouteLabel', { village: vName, buyer: buyerName })}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          {m.buyer?.type ? enumLabel('buyerType', m.buyer.type) : ''}
                          {m.buyer?.distance_km != null ? ` · ${m.buyer.distance_km} ${t('common.kmUnit')}` : ''} ·{' '}
                          {formatDate(m.pickup_date)}
                        </div>
                      </div>
                      <StatusChip status={m.status} />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="tabular-nums text-[var(--text-secondary)]">
                        <strong className="text-white">{formatNumber(m.tonnes, 0)} {t('common.tonnesUnit')}</strong> ·{' '}
                        {m.price_per_tonne_inr != null
                          ? `${formatINR(m.price_per_tonne_inr)}${t('common.perTonne')}`
                          : t('common.pricePending')}{' '}
                        · {t('exchange.netToFarmers')}{' '}
                        <strong className="text-[var(--accent-amber)]">
                          {m.net_to_farmers_inr != null ? formatINR(m.net_to_farmers_inr) : '—'}
                        </strong>
                      </div>

                      <div className="inline-flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                        {m.status === 'PROPOSED' && (
                          <button
                            type="button"
                            onClick={() => confirmMut.mutate(m.match_id)}
                            disabled={confirmMut.isPending}
                            className="rounded-md bg-[#1F7A4A] hover:bg-[#18623B] px-2.5 py-1 text-[11px] font-semibold text-white"
                          >
                            {t('exchange.btnConfirm')}
                          </button>
                        )}
                        {m.status === 'CONFIRMED' && nextStage && (
                          <button
                            type="button"
                            onClick={() => stageMut.mutate({ id: m.match_id, stage: nextStage })}
                            disabled={stageMut.isPending}
                            className="rounded-md bg-[#1F7A4A] hover:bg-[#18623B] px-2.5 py-1 text-[11px] font-semibold text-white"
                          >
                            {t('exchange.btnAdvance')}
                          </button>
                        )}
                        {(m.status === 'PROPOSED' || m.status === 'CONFIRMED') && (
                          <button
                            type="button"
                            onClick={() => setCancelTarget(m)}
                            className="rounded-md bg-[#3A1616] border border-[#EF4444]/40 hover:bg-[#521D1D] px-2.5 py-1 text-[11px] font-semibold text-[#FCA5A5]"
                          >
                            {t('exchange.btnCancel')}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </Card>

        {/* Right 5 cols: Map + Capacity */}
        <div className="lg:col-span-5 space-y-3.5">
          <Card title={t('exchange.routeMapTitle')}>
            <SatelliteMap points={mapPoints} routes={routes} heightClass="h-[260px]" />
            <div className="text-[11px] text-[var(--text-muted)]">{t('exchange.routeMapNote')}</div>
          </Card>

          <Card title={t('exchange.buyerCapTitle')}>
            <div className="space-y-3">
              {(capQ.data || [])
                .filter((b) => showSample || !String(b.name || '').toLowerCase().startsWith('sample'))
                .map((b) => {
                  const cap = Number(b.capacity_t_per_day || 0)
                  const matched = Number(b.matched_tonnes || 0)
                  const pct = cap > 0 ? Math.round((matched / cap) * 1000) / 10 : null
                  const over = pct !== null && pct > 100
                  return (
                    <div key={b.buyer_id} className="space-y-1">
                      <div className="flex items-center justify-between text-xs gap-2">
                        <span className="font-semibold text-white truncate">
                          {b.name} {b.type ? <span className="text-[var(--text-muted)] font-normal">({enumLabel('buyerType', b.type)})</span> : null}
                        </span>
                        <span className={`tabular-nums shrink-0 ${over ? 'text-[var(--accent-red)] font-bold' : 'text-[var(--text-secondary)]'}`}>
                          {cap > 0
                            ? `${formatNumber(matched, 0)} / ${formatNumber(cap, 0)} ${t('common.perDay')} (${pct}%${over ? ` · ${t('common.overCapacity')}` : ''})`
                            : t('common.capacityNotSet')}
                        </span>
                      </div>
                      {pct !== null && (
                        <div className="h-2 rounded-full bg-[#08110D] border border-[var(--border-subtle)] overflow-hidden">
                          <div
                            className={`h-full rounded-full ${over ? 'bg-[var(--accent-red)]' : pct >= 80 ? 'bg-[var(--accent-amber)]' : 'bg-[var(--accent-green)]'}`}
                            style={{ width: `${Math.min(100, pct)}%` }}
                          />
                        </div>
                      )}
                    </div>
                  )
                })}
            </div>
          </Card>
        </div>
      </div>

      {/* Stage Tracker & Expandable Logistics Details */}
      {activeMatch && (
        <Card title={t('exchange.trackerTitle')}>
          <StageTracker currentStage={activeMatch.fulfilment_stage} />
          <Accordion title={t('exchange.logisticsDetails')}>
            <div className="text-xs text-[var(--text-secondary)] flex flex-wrap gap-4">
              <span>Baler: <strong className="text-white">{activeMatch.baler?.id || '—'}</strong></span>
              <span>Truck: <strong className="text-white">{activeMatch.truck?.id || '—'}</strong></span>
              <span>{t('exchange.notVerifiedClaim')}</span>
            </div>
          </Accordion>
        </Card>
      )}

      {/* Cancel Modal */}
      {cancelTarget && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="glass-panel max-w-sm w-full p-5 space-y-4">
            <h3 className="text-base font-bold text-white">
              {t('exchange.cancelModalTitle', { id: villageNames[cancelTarget.village_id] || cancelTarget.village_id })}
            </h3>
            <p className="text-xs text-[var(--text-secondary)]">
              {t('exchange.cancelModalBody', {
                village: villageNames[cancelTarget.village_id] || cancelTarget.village_id,
                buyer: cancelTarget.buyer?.name || cancelTarget.buyer?.id || '—',
              })}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="rounded-lg border border-[var(--border-pill)] bg-[var(--bg-subcard)] px-3 py-1.5 text-xs font-semibold text-white"
              >
                {t('exchange.keepMatch')}
              </button>
              <button
                type="button"
                disabled={cancelMut.isPending}
                onClick={() => cancelMut.mutate(cancelTarget.match_id)}
                className="rounded-lg bg-[var(--accent-red)] px-3 py-1.5 text-xs font-bold text-white"
              >
                {cancelMut.isPending ? t('exchange.cancelling') : t('exchange.confirmCancel')}
              </button>
            </div>
          </div>
        </div>
      )}
    </SunehriShell>
  )
}
