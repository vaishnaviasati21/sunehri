import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { CalendarCheck, CheckCircle2, Factory, HandCoins, Sprout } from 'lucide-react'
import { SunehriShell } from '../../components/layout/SunehriShell.jsx'
import { FormulaTooltip } from '../../components/FormulaTooltip.jsx'
import { PageGuideHelp } from '../../components/PageGuideHelp.jsx'
import { VoiceSummaryPlayer } from '../../components/VoiceSummaryPlayer.jsx'
import { ConfidenceBadge, DataSourceBadge, StatusChip } from '../../components/ui/Badges.jsx'
import { EmptyState, ErrorBanner, Skeleton } from '../../components/ui/Feedback.jsx'
import { Accordion, Card, StageTracker } from '../../components/ui/Primitives.jsx'
import { setLanguage } from '../../i18n/index.js'
import { api } from '../../lib/api.js'
import { useAuth } from '../../lib/auth.jsx'
import { useDate } from '../../context/DateContext.jsx'
import { useEnumLabel } from '../../lib/enums.js'
import { formatDate, formatINR, formatNumber, formatTonnes } from '../../lib/format.js'
import { buildFarmerDailyVoiceSummary, buildResidueOptionsVoiceSummary } from '../../lib/voiceSummaries.js'

export default function FarmerHome() {
  const { t, i18n } = useTranslation()
  const enumLabel = useEnumLabel()
  const { user } = useAuth()
  const qc = useQueryClient()
  const [err, setErr] = useState(null)

  useEffect(() => {
    if (!localStorage.getItem('sunehri_lang')) {
      setLanguage('pa')
    }
  }, [])

  const villageId = user?.village_id
  const { selectedDate, satellitePassDate, mode } = useDate()
  const fcQ = useQuery({
    queryKey: ['farmer-forecast', villageId, selectedDate],
    queryFn: () => api.forecast(villageId, { as_of: selectedDate }),
    enabled: Boolean(villageId),
  })
  const decQ = useQuery({
    queryKey: ['farmer-decision', villageId],
    queryFn: () => api.decision(villageId),
    enabled: Boolean(villageId),
  })
  const matchesQ = useQuery({
    queryKey: ['farmer-matches', villageId, selectedDate],
    queryFn: () => api.matches({ village_id: villageId, limit: 20, as_of: selectedDate }),
    enabled: Boolean(villageId),
  })
  const notifQ = useQuery({
    queryKey: ['farmer-notifications', villageId],
    queryFn: () => api.notifications({ limit: 20 }),
    enabled: Boolean(villageId),
  })

  const confirmMut = useMutation({
    mutationFn: (matchId) => api.confirmMatch(matchId),
    onSuccess: () => {
      setErr(null)
      qc.invalidateQueries({ queryKey: ['farmer-matches'] })
      qc.invalidateQueries({ queryKey: ['farmer-notifications'] })
    },
    onError: (e) => setErr(e),
  })

  const fc = fcQ.data
  const dec = decQ.data
  const matches = matchesQ.data || []
  const activeMatch = matches.find((m) => m.status !== 'CANCELLED') || matches[0] || null
  const matchNotifs = (notifQ.data?.items || []).filter(
    (n) => !activeMatch || n.match_id === activeMatch.match_id || n.village_id === villageId
  )
  const previewMsg =
    matchNotifs.find((n) => n.language === i18n.language)?.body ||
    matchNotifs[0]?.body ||
    null

  const dailyVoiceText = buildFarmerDailyVoiceSummary({
    fc,
    dec,
    activeMatch,
    selectedDate,
    mode,
    lang: i18n.language,
  })
  const optionsVoiceText = buildResidueOptionsVoiceSummary({
    fc,
    dec,
    selectedDate,
    mode,
    lang: i18n.language,
  })

  return (
    <SunehriShell>
      {err && <ErrorBanner error={err} />}
      <PageGuideHelp pageKey="farmer" />

      {!villageId ? (
        <EmptyState title={t('farmer.noVillageLinked')} />
      ) : (
        <div className="max-w-2xl mx-auto space-y-4 text-base sm:text-[18px]">
          {dailyVoiceText && (
            <VoiceSummaryPlayer
              title={t('voice.dailyTitle')}
              text={dailyVoiceText}
              selectedDate={selectedDate}
            />
          )}

          {/* (a) Harvest window + Your village's straw (estimate) */}
          <Card title={t('farmer.harvestStatus')}>
            {fcQ.isLoading ? (
              <Skeleton className="h-28" />
            ) : fc ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <StatusChip status={fc.harvest.status} />
                  <span className="text-xl font-extrabold text-white">{formatDate(fc.harvest.expected_date)}</span>
                  <FormulaTooltip
                    title={t('formula.harvestTitle')}
                    formula={t('formula.harvestExpr')}
                    inputs={[
                      { label: 'Expected Date', value: formatDate(fc.harvest.expected_date) },
                      { label: 'Selected Date', value: selectedDate },
                      { label: 'Days Left', value: fc.days_to_harvest != null ? `${fc.days_to_harvest} d` : '—' },
                    ]}
                    sourceTag={`Modelled harvest window · Real Sentinel-2 NDVI pass (${satellitePassDate})`}
                  />
                </div>
                <div className="text-sm text-[var(--text-secondary)]">
                  {t('farmer.expectedWindow', {
                    date: formatDate(fc.harvest.expected_date),
                    start: formatDate(fc.harvest.earliest_date),
                    end: formatDate(fc.harvest.latest_date),
                  })}
                </div>
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subcard)] p-3.5 flex items-center gap-3">
                  <div className="h-12 w-12 rounded-full bg-[#3A2510] border border-[#F5B301]/35 flex items-center justify-center text-[var(--accent-amber)] shrink-0">
                    <Sprout className="h-6 w-6" aria-hidden="true" />
                  </div>
                  <div className="space-y-1">
                    <div className="text-xs text-[var(--text-muted)] flex items-center gap-1.5">
                      <span>{t('farmer.villageStrawEst')}</span>
                      <FormulaTooltip
                        title={t('formula.residueTitle')}
                        formula={t('formula.residueExpr')}
                        inputs={[
                          { label: 'Expected', value: formatTonnes(fc.straw.expected_tonnes) },
                          { label: 'Range', value: `${formatNumber(fc.straw.low_tonnes, 0)}–${formatNumber(fc.straw.high_tonnes, 0)} t` },
                        ]}
                        sourceTag={`Derived from Sentinel-2 paddy area & DES yield (${fc.data_source || 'model'})`}
                      />
                    </div>
                    <div className="text-xl font-extrabold tabular-nums text-white">
                      {formatTonnes(fc.straw.expected_tonnes)}
                    </div>
                    <div className="text-xs text-[var(--text-secondary)] tabular-nums">
                      {t('farmer.rangeTonnes', {
                        low: formatNumber(fc.straw.low_tonnes, 0),
                        high: formatNumber(fc.straw.high_tonnes, 0),
                      })}
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <ConfidenceBadge tag={fc.confidence.tag} reasons={fc.confidence.reasons} showPrefix />
                  <DataSourceBadge source={fc.data_source} />
                </div>
              </div>
            ) : (
              <EmptyState title={t('farmer.noForecast')} />
            )}
          </Card>

          {/* (b) Best choice + closed "See all 3 options" */}
          <Card title={t('farmer.recommendedAction')}>
            {decQ.isLoading ? (
              <Skeleton className="h-24" />
            ) : dec ? (
              <div className="space-y-3">
                <div className="flex items-center gap-3">
                  <div className="h-12 w-12 rounded-full bg-[#163D27] border border-[#22C55E]/35 flex items-center justify-center text-[var(--accent-green)] shrink-0">
                    <HandCoins className="h-6 w-6" aria-hidden="true" />
                  </div>
                  <div className="space-y-1">
                    <div className="text-lg font-extrabold text-[#15803D] flex items-center gap-1.5">
                      <span>{t('farmer.bestChoiceLabel', { choice: enumLabel('decisionOption', dec.best_option) })}</span>
                      <FormulaTooltip
                        title={t('formula.economicsTitle')}
                        formula={t('formula.economicsExpr')}
                        inputs={[
                          { label: 'Net', value: `${formatINR(dec.per_tonne_inr[dec.best_option]?.net)}/t` },
                        ]}
                        sourceTag="Modelled farmer net-margin economics (regional MSP & baling rates)"
                      />
                    </div>
                    <p className="text-sm text-[var(--text-primary)]">
                      {t('farmer.keepPerTonneNote', {
                        amount: formatINR(dec.per_tonne_inr[dec.best_option]?.net),
                      })}
                    </p>
                  </div>
                </div>

                {optionsVoiceText && (
                  <VoiceSummaryPlayer
                    title={t('voice.optionsTitle')}
                    text={optionsVoiceText}
                    selectedDate={selectedDate}
                  />
                )}

                <Accordion title={t('farmer.seeAll3Options')}>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                    {['keep', 'sell', 'feed'].map((opt) => (
                      <div key={opt} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subcard)] p-3 text-center space-y-1">
                        <div className="font-bold text-white">{enumLabel('decisionOption', opt)}</div>
                        <div className="text-[var(--text-muted)]">
                          {t('decisions.gainLabel')}: {formatINR(dec.per_tonne_inr[opt]?.gain)}
                        </div>
                        <div className="text-[var(--text-muted)]">
                          {t('decisions.costLabel')}: {formatINR(dec.per_tonne_inr[opt]?.cost)}
                        </div>
                        <div className="font-extrabold text-[#15803D]">
                          {t('decisions.netLabel')}: {formatINR(dec.per_tonne_inr[opt]?.net)}{t('common.perTonne')}
                        </div>
                      </div>
                    ))}
                  </div>
                </Accordion>
              </div>
            ) : (
              <EmptyState title={t('farmer.noDecision')} />
            )}
          </Card>

          {/* (c) Pickup offer + Confirm button + 4-step tracker */}
          <Card title={t('farmer.activePickupOffer')} right={<DataSourceBadge source="optimizer" />}>
            {matchesQ.isLoading ? (
              <Skeleton className="h-44" />
            ) : !activeMatch ? (
              <EmptyState title={t('farmer.noPickupFriendly')} />
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subcard)] p-3.5 space-y-1">
                    <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
                      <Factory className="h-4 w-4" aria-hidden="true" />
                      <span>{t('farmer.buyerLabel')}</span>
                    </div>
                    <div className="font-bold text-white">{activeMatch.buyer?.name || activeMatch.buyer?.id || '—'}</div>
                    {activeMatch.buyer?.distance_km != null && (
                      <div className="text-xs text-[var(--text-secondary)]">
                        {activeMatch.buyer.distance_km} {t('common.kmUnit')}
                      </div>
                    )}
                  </div>

                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subcard)] p-3.5 space-y-1">
                    <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
                      <CalendarCheck className="h-4 w-4" aria-hidden="true" />
                      <span>{t('farmer.pickupDateLabel')}</span>
                    </div>
                    <div className="font-bold text-white">{formatDate(activeMatch.pickup_date)}</div>
                    <div className="text-xs text-[var(--text-secondary)]">
                      {formatNumber(activeMatch.tonnes, 0)} {t('common.tonnesUnit')}
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subcard)] p-3.5 flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span>
                    {t('farmer.offeredPriceLabel')}{' '}
                    <strong className="text-[var(--accent-amber)]">
                      {activeMatch.price_per_tonne_inr != null
                        ? `${formatINR(activeMatch.price_per_tonne_inr)}${t('common.perTonne')}`
                        : t('common.pricePending')}
                    </strong>
                  </span>
                  <span>
                    {t('farmer.netEarningsLabel')}{' '}
                    <strong className="text-[var(--accent-amber)]">
                      {formatINR(activeMatch.net_to_farmers_inr)} {t('common.estShort')}
                    </strong>
                  </span>
                </div>

                <button
                  type="button"
                  disabled={activeMatch.status !== 'PROPOSED' || confirmMut.isPending}
                  onClick={() => confirmMut.mutate(activeMatch.match_id)}
                  className={`w-full min-h-[52px] rounded-xl py-3 px-4 text-base font-extrabold flex items-center justify-center gap-2 transition-colors ${
                    activeMatch.status === 'PROPOSED'
                      ? 'bg-[var(--accent-green)] hover:bg-[#16A34A] text-[#07150D]'
                      : 'bg-[#163D27] border border-[#22C55E]/40 text-white cursor-not-allowed'
                  }`}
                >
                  <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                  <span>
                    {activeMatch.status === 'PROPOSED'
                      ? confirmMut.isPending
                        ? t('farmer.confirming')
                        : t('farmer.confirmPickup')
                      : t('farmer.confirmedState', { status: enumLabel('matchStatus', activeMatch.status) })}
                  </span>
                </button>

                <StageTracker currentStage={activeMatch.fulfilment_stage} compact />
              </div>
            )}
          </Card>

          <Accordion title={t('farmer.seeMessagePreview')}>
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subcard)] p-3.5 text-sm leading-relaxed text-[var(--text-primary)]">
              {previewMsg || t('farmer.noEnSms')}
            </div>
          </Accordion>
        </div>
      )}
    </SunehriShell>
  )
}
