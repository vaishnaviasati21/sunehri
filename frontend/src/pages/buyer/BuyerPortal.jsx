import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { CheckCircle2 } from 'lucide-react'
import { SunehriShell } from '../../components/layout/SunehriShell.jsx'
import { FormulaTooltip } from '../../components/FormulaTooltip.jsx'
import { PageGuideHelp } from '../../components/PageGuideHelp.jsx'
import { VoiceSummaryPlayer } from '../../components/VoiceSummaryPlayer.jsx'
import { StatusChip } from '../../components/ui/Badges.jsx'
import { EmptyState, ErrorBanner, Skeleton } from '../../components/ui/Feedback.jsx'
import { Card } from '../../components/ui/Primitives.jsx'
import { api } from '../../lib/api.js'
import { useAuth } from '../../lib/auth.jsx'
import { useDate } from '../../context/DateContext.jsx'
import { useEnumLabel } from '../../lib/enums.js'
import { formatDate, formatINR, formatNumber } from '../../lib/format.js'
import { buildBuyerSupplyVoiceSummary } from '../../lib/voiceSummaries.js'

export default function BuyerPortal() {
  const { t, i18n } = useTranslation()
  const enumLabel = useEnumLabel()
  const { user } = useAuth()
  const qc = useQueryClient()
  const [actionErr, setActionErr] = useState(null)
  const { selectedDate, mode } = useDate()

  const matchesQ = useQuery({
    queryKey: ['buyer-matches', user?.buyer_id, selectedDate],
    queryFn: () => api.matches({ buyer_id: user?.buyer_id || undefined, limit: 100, as_of: selectedDate }),
  })
  const capQ = useQuery({ queryKey: ['buyer-capacity'], queryFn: api.buyersCapacity })
  const geoQ = useQuery({
    queryKey: ['buyer-villages-geo', selectedDate],
    queryFn: () => api.villagesGeoJson({ as_of: selectedDate }),
  })

  const invalidate = () => {
    setActionErr(null)
    qc.invalidateQueries({ queryKey: ['buyer-matches'] })
    qc.invalidateQueries({ queryKey: ['buyer-capacity'] })
  }

  const confirmMut = useMutation({
    mutationFn: (id) => api.confirmMatch(id),
    onSuccess: invalidate,
    onError: (e) => setActionErr(e),
  })
  const stageMut = useMutation({
    mutationFn: ({ id, stage }) => api.updateMatchStage(id, stage),
    onSuccess: invalidate,
    onError: (e) => setActionErr(e),
  })

  const villageNames = Object.fromEntries(
    (geoQ.data?.features || []).map((f) => [f.properties.village_id, f.properties.village_name])
  )

  const matches = matchesQ.data || []
  const myCap = (capQ.data || []).find((c) => c.buyer_id === user?.buyer_id) || capQ.data?.[0] || null
  const capPerDay = Number(myCap?.capacity_t_per_day || 0)
  const matchedPerDay = Number(myCap?.matched_tonnes || 0)
  const utilPct = capPerDay > 0 ? Math.min(100, Math.round((matchedPerDay / capPerDay) * 100)) : null

  const nextActionFor = (m) => {
    if (m.status === 'PROPOSED') {
      return {
        label: t('exchange.btnConfirm'),
        onClick: () => confirmMut.mutate(m.match_id),
        disabled: confirmMut.isPending,
      }
    }
    if (m.status === 'CONFIRMED') {
      if (m.fulfilment_stage === 'assigned') {
        return {
          label: t('buyer.markBaled'),
          onClick: () => stageMut.mutate({ id: m.match_id, stage: 'baled' }),
          disabled: stageMut.isPending,
        }
      }
      if (m.fulfilment_stage === 'baled') {
        return {
          label: t('buyer.markInTransit'),
          onClick: () => stageMut.mutate({ id: m.match_id, stage: 'in_transit' }),
          disabled: stageMut.isPending,
        }
      }
      if (m.fulfilment_stage === 'in_transit') {
        return {
          label: t('buyer.markDelivered'),
          onClick: () => stageMut.mutate({ id: m.match_id, stage: 'delivered' }),
          disabled: stageMut.isPending,
        }
      }
    }
    return null
  }

  return (
    <SunehriShell provenanceKey="topbar.provenanceOptimizer">
      {(matchesQ.error || actionErr) && (
        <ErrorBanner error={actionErr || matchesQ.error} onRetry={matchesQ.refetch} />
      )}
      <PageGuideHelp pageKey="buyer" />

      {/* Top Capacity Bar */}
      <Card title={myCap ? myCap.name : t('buyer.dailyPlantCap')}>
        {capQ.isLoading ? (
          <Skeleton className="h-12" />
        ) : capPerDay > 0 ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-white inline-flex items-center gap-1.5">
                <span>
                  {t('buyer.bookedOfDay', {
                    booked: formatNumber(matchedPerDay, 0),
                    total: formatNumber(capPerDay, 0),
                  })}
                </span>
                <FormulaTooltip
                  title={t('formula.residueTitle')}
                  formula={t('formula.residueExpr')}
                  inputs={[
                    { label: 'Booked', value: `${formatNumber(matchedPerDay, 0)} t/day` },
                    { label: 'Capacity', value: `${formatNumber(capPerDay, 0)} t/day` },
                    { label: 'Utilisation', value: `${utilPct}%` },
                  ]}
                  sourceTag="Simulated bio-energy plant capacity & derived village residue supply"
                />
              </span>
              <span className="font-bold tabular-nums text-[var(--accent-green-bright)]">{utilPct}%</span>
            </div>
            <div className="h-2.5 rounded-full bg-[#08110D] border border-[var(--border-subtle)] overflow-hidden">
              <div
                className={`h-full rounded-full ${utilPct >= 80 ? 'bg-[var(--accent-amber)]' : 'bg-[var(--accent-green)]'}`}
                style={{ width: `${utilPct}%` }}
              />
            </div>
            <VoiceSummaryPlayer
              title={t('voice.buyerTitle')}
              text={buildBuyerSupplyVoiceSummary({
                myCap,
                matches,
                selectedDate,
                mode,
                lang: i18n.language,
              })}
              selectedDate={selectedDate}
            />
          </div>
        ) : (
          <div className="text-xs text-[var(--text-muted)]">{t('common.capacityNotSet')}</div>
        )}
      </Card>

      {/* Delivery Cards */}
      <Card title={t('buyer.incomingMatchesTitle')}>
        {matchesQ.isLoading ? (
          <Skeleton className="h-56" />
        ) : matches.length === 0 ? (
          <EmptyState title={t('buyer.noAssignedMatches')} />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {matches.map((m) => {
              const action = nextActionFor(m)
              const vName = villageNames[m.village_id] || m.village_id
              return (
                <div
                  key={m.match_id}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subcard)] p-4 flex flex-col justify-between gap-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-bold text-white">{vName}</div>
                      <div className="text-xs text-[var(--text-muted)]">
                        {formatDate(m.pickup_date)} · {enumLabel('stage', m.fulfilment_stage)}
                      </div>
                    </div>
                    <StatusChip status={m.status} />
                  </div>

                  <div className="flex items-center justify-between text-xs tabular-nums">
                    <span className="font-semibold text-white">
                      {formatNumber(m.tonnes, 0)} {t('common.tonnesUnit')}
                    </span>
                    <span className="font-semibold text-[var(--accent-amber)]">
                      {m.price_per_tonne_inr != null
                        ? `${formatINR(m.price_per_tonne_inr)}${t('common.perTonne')}`
                        : t('common.pricePending')}
                    </span>
                  </div>

                  {action ? (
                    <button
                      type="button"
                      disabled={action.disabled}
                      onClick={action.onClick}
                      className="w-full min-h-[42px] rounded-lg bg-[var(--accent-green)] hover:bg-[#16A34A] text-xs font-extrabold text-[#07150D] disabled:opacity-60"
                    >
                      {action.label}
                    </button>
                  ) : (
                    <div className="w-full min-h-[42px] rounded-lg border border-[#1E4D33] bg-[#12301F] flex items-center justify-center gap-1.5 text-xs font-semibold text-white">
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      <span>{m.fulfilment_stage === 'delivered' || m.status === 'COMPLETED' ? t('buyer.doneCheck') : enumLabel('matchStatus', m.status)}</span>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </Card>
    </SunehriShell>
  )
}
