import { useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceArea,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { AlertTriangle, ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react'
import { SunehriShell } from '../../components/layout/SunehriShell.jsx'
import { FormulaTooltip } from '../../components/FormulaTooltip.jsx'
import { PageGuideHelp } from '../../components/PageGuideHelp.jsx'
import { VoiceSummaryPlayer } from '../../components/VoiceSummaryPlayer.jsx'
import { ConfidenceBadge, DataSourceBadge, StatusChip } from '../../components/ui/Badges.jsx'
import { EmptyState, ErrorBanner, Skeleton } from '../../components/ui/Feedback.jsx'
import { Accordion, Card, JsonPanel, SliderField } from '../../components/ui/Primitives.jsx'
import { api } from '../../lib/api.js'
import { useDate } from '../../context/DateContext.jsx'
import { useEnumLabel } from '../../lib/enums.js'
import { formatDate, formatINR, formatNumber, formatTonnes } from '../../lib/format.js'
import { buildResidueOptionsVoiceSummary } from '../../lib/voiceSummaries.js'

const PAGE_SIZE = 25

export default function VillageIntelligence() {
  const { t, i18n } = useTranslation()
  const enumLabel = useEnumLabel()
  const [searchParams] = useSearchParams()
  const initialVillage = searchParams.get('village')

  const [search, setSearch] = useState('')
  const [district, setDistrict] = useState('')
  const [confidence, setConfidence] = useState('')
  const [page, setPage] = useState(0)
  const [selectedId, setSelectedId] = useState(initialVillage)
  const [seriesTab, setSeriesTab] = useState('ndvi')
  const { selectedDate, satellitePassDate, mode } = useDate()

  // What-if simulator state
  const [overrideSliders, setOverrideSliders] = useState(null)
  const [simResult, setSimResult] = useState(null)
  const debounceRef = useRef(null)

  const listQ = useQuery({
    queryKey: ['villages', district, confidence, search, page, selectedDate],
    queryFn: () =>
      api.villages({
        district: district || undefined,
        confidence: confidence || undefined,
        search: search || undefined,
        sort_by: 'village_id',
        sort_dir: 'asc',
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
        as_of: selectedDate,
      }),
  })

  const rows = listQ.data || []
  const activeId = selectedId || rows[0]?.village_id || null
  const activeRow = rows.find((r) => r.village_id === activeId) || rows[0] || null

  const forecastQ = useQuery({
    queryKey: ['forecast', activeId, selectedDate],
    queryFn: () => api.forecast(activeId, { as_of: selectedDate }),
    enabled: Boolean(activeId),
  })
  const decisionQ = useQuery({
    queryKey: ['decision', activeId],
    queryFn: () => api.decision(activeId),
    enabled: Boolean(activeId),
  })
  const ndviQ = useQuery({
    queryKey: ['ndvi', activeId],
    queryFn: () => api.ndviSeries(activeId),
    enabled: Boolean(activeId),
  })
  const weatherQ = useQuery({
    queryKey: ['weather', activeId],
    queryFn: () => api.weatherSeries(activeId),
    enabled: Boolean(activeId),
  })

  const simMutation = useMutation({
    mutationFn: ({ vid, body }) => api.simulateDecision(vid, body),
    onSuccess: (data) => setSimResult(data),
  })

  const fc = forecastQ.data
  const currentDec = simResult || decisionQ.data
  const sliders = overrideSliders ?? decisionQ.data?.assumptions ?? null

  const handleSliderChange = (key, val) => {
    const next = { ...(sliders || {}), [key]: val }
    setOverrideSliders(next)
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => {
      if (activeId) simMutation.mutate({ vid: activeId, body: next })
    }, 250)
  }

  const BOUNDS = [
    { key: 'fertilizer_value_per_tonne', label: t('decisions.fertilizerValue'), unit: t('common.perTonne'), min: 0, max: 5000, step: 20, prefix: '₹' },
    { key: 'baling_cost_per_tonne', label: t('decisions.balingCost'), unit: t('common.perTonne'), min: 0, max: 2000, step: 25, prefix: '₹' },
    { key: 'distance_km', label: t('decisions.distanceToBuyer'), unit: ` ${t('common.kmUnit')}`, min: 0, max: 500, step: 1, prefix: '' },
    { key: 'transport_cost_per_tonne_per_km', label: t('decisions.transportRate'), unit: `${t('common.perTonne')}/${t('common.kmUnit')}`, min: 0, max: 100, step: 0.5, prefix: '₹' },
    { key: 'diesel_price_per_litre', label: t('decisions.dieselPrice'), unit: '/L', min: 50, max: 200, step: 1, prefix: '₹' },
  ]

  const OPTION_META = [
    { key: 'keep', title: enumLabel('decisionOption', 'keep'), gainLabel: t('decisions.gainLabel'), costLabel: t('decisions.costLabel') },
    { key: 'sell', title: enumLabel('decisionOption', 'sell'), gainLabel: t('decisions.offeredLabel'), costLabel: t('decisions.balingTransportLabel') },
    { key: 'feed', title: enumLabel('decisionOption', 'feed'), gainLabel: t('decisions.priceLabel'), costLabel: t('decisions.handlingLabel') },
  ]

  const chartData = currentDec
    ? ['keep', 'sell', 'feed'].map((k) => ({
        option: enumLabel('decisionOption', k),
        gain: currentDec.per_tonne_inr[k].gain,
        cost: currentDec.per_tonne_inr[k].cost,
        net: currentDec.per_tonne_inr[k].net,
      }))
    : []

  const ndviData = (ndviQ.data || []).map((p) => ({ ...p, date: String(p.obs_date) }))
  const recentWeather = (weatherQ.data || []).slice(-14)
  const isSampleVillage = String(fc?.village_name || activeRow?.village_name || '').toLowerCase().includes('sample')

  return (
    <SunehriShell
      searchValue={search}
      onSearchChange={(v) => {
        setSearch(v)
        setPage(0)
      }}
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
      {(listQ.error || simMutation.error) && (
        <ErrorBanner error={simMutation.error || listQ.error} onRetry={listQ.refetch} />
      )}
      <PageGuideHelp pageKey="villages" />

      {/* Short prototype caveat */}
      <div className="rounded-xl border border-[#D99A00] bg-[#FEF3C7] px-3.5 py-2 text-xs text-[#78350F] font-medium flex flex-wrap items-center gap-2">
        <AlertTriangle className="h-4 w-4 shrink-0 text-[#B45309]" aria-hidden="true" />
        <span className="font-bold uppercase tracking-wide text-[10px] rounded bg-[#F59E0B]/25 px-1.5 py-0.5 text-[#92400E] shrink-0">
          Model Caveat
        </span>
        <span>{t('villages.shortCaveat')}</span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
        {/* Left 4 cols: Searchable Village List */}
        <Card className="lg:col-span-4" title={t('nav.villages')}>
          {listQ.isLoading ? (
            <Skeleton className="h-80" />
          ) : rows.length === 0 ? (
            <EmptyState title={t('villages.noVillagesMatch')} />
          ) : (
            <div className="space-y-1.5 max-h-[520px] overflow-y-auto pr-1">
              {rows.map((r) => {
                const isSel = r.village_id === activeId
                const sampleRow = String(r.village_name || '').toLowerCase().includes('sample')
                return (
                  <button
                    key={r.village_id}
                    type="button"
                    onClick={() => {
                      setSelectedId(r.village_id)
                      setOverrideSliders(null)
                      setSimResult(null)
                    }}
                    className={`w-full text-left rounded-xl border px-3 py-2.5 transition-colors flex items-center justify-between gap-2 ${
                      isSel
                        ? 'village-card-selected bg-[#12301F] border-[#1E4D33] border-l-4 border-l-[#D99A00] text-[#FFFFFF]'
                        : 'bg-[var(--bg-subcard)] border-[var(--border-subtle)] hover:border-[var(--border-pill)]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className={`text-xs flex items-center gap-1.5 ${isSel ? 'font-semibold text-[#FFFFFF]' : 'font-bold text-[#12301F]'}`}>
                        <span className="truncate">{r.village_name}</span>
                        {sampleRow && (
                          <span
                            className={`rounded-full border px-1.5 py-0.5 text-[9px] font-semibold ${
                              isSel
                                ? 'bg-[#234D34] border-[#CDE3D4]/40 text-[#F8FAF8]'
                                : 'bg-[#251D3D] border-[#A78BFA]/40 text-[#C4B5FD]'
                            }`}
                          >
                            {t('common.sampleBadge')}
                          </span>
                        )}
                      </div>
                      <div className={`text-[11px] ${isSel ? 'text-[#CDE3D4]' : 'text-[var(--text-muted)]'}`}>
                        {r.district} · <span className="text-[10px]">{r.village_id}</span>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className={`text-xs font-semibold tabular-nums ${isSel ? 'text-[#F5C84C]' : 'text-[var(--accent-green)]'}`}>
                        {formatTonnes(r.expected_straw_tonnes)}
                      </div>
                      <StatusChip status={r.harvest_status} />
                    </div>
                  </button>
                )
              })}
            </div>
          )}

          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              disabled={page === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subcard)] px-2.5 py-1 text-xs font-semibold disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              <span>{t('common.previous')}</span>
            </button>
            <span className="text-[11px] text-[var(--text-muted)] tabular-nums">{t('common.page', { page: page + 1 })}</span>
            <button
              type="button"
              disabled={rows.length < PAGE_SIZE}
              onClick={() => setPage((p) => p + 1)}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subcard)] px-2.5 py-1 text-xs font-semibold disabled:opacity-40"
            >
              <span>{t('common.next')}</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </Card>

        {/* Right 8 cols: Village Summary + Keep/Sell/Feed + Accordions */}
        <div className="lg:col-span-8 space-y-3.5">
          {/* Card 1: Harvest & Straw Forecast */}
          <Card
            title={fc ? `${fc.village_name} — ${fc.district}` : t('villages.forecastTitle')}
            right={
              <div className="flex flex-wrap items-center gap-1.5">
                {isSampleVillage && (
                  <span className="rounded-full bg-[#251D3D] border border-[#A78BFA]/40 px-2 py-0.5 text-[10px] font-semibold text-[#C4B5FD]">
                    {t('common.sampleBadge')}
                  </span>
                )}
                {fc && <ConfidenceBadge tag={fc.confidence.tag} reasons={fc.confidence.reasons} />}
                {fc && <DataSourceBadge source={fc.data_source} />}
              </div>
            }
          >
            {forecastQ.isLoading ? (
              <Skeleton className="h-24" />
            ) : !fc ? (
              <EmptyState title={t('villages.noForecastEmpty')} />
            ) : (
              <div className="space-y-2">
                <div className="text-[11px] text-[var(--text-muted)]">{fc.village_id}</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-xl bg-[var(--bg-subcard)] border border-[var(--border-subtle)] p-3">
                    <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-1.5">
                      <span>{t('villages.expectedHarvestLabel')}</span>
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
                    <div className="text-lg font-extrabold text-white mt-0.5">{formatDate(fc.harvest.expected_date)}</div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      {t('villages.windowLabel', {
                        start: formatDate(fc.harvest.earliest_date),
                        end: formatDate(fc.harvest.latest_date),
                      })}
                    </div>
                  </div>
                  <div className="rounded-xl bg-[var(--bg-subcard)] border border-[var(--border-subtle)] p-3">
                    <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-1.5">
                      <span>{t('villages.expectedStrawLabel')}</span>
                      <FormulaTooltip
                        title={t('formula.residueTitle')}
                        formula={t('formula.residueExpr')}
                        inputs={[
                          { label: 'Area (ha)', value: activeRow?.paddy_area_ha != null ? `${formatNumber(activeRow.paddy_area_ha, 1)} ha` : '—' },
                          { label: 'Expected', value: formatTonnes(fc.straw.expected_tonnes) },
                        ]}
                        sourceTag={`Derived from Sentinel-2 paddy area & DES yield (${fc.data_source || 'model'})`}
                      />
                    </div>
                    <div className="text-lg font-extrabold text-white tabular-nums mt-0.5">
                      {formatTonnes(fc.straw.expected_tonnes)} {t('common.estShort')}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
                      {t('villages.rangeLowHigh', {
                        low: formatNumber(fc.straw.low_tonnes, 0),
                        high: formatNumber(fc.straw.high_tonnes, 0),
                      })}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </Card>

          {/* Card 2: Keep / Sell / Feed Comparison */}
          <Card title={t('decisions.comparisonTitle')}>
            {decisionQ.isLoading ? (
              <Skeleton className="h-36" />
            ) : !currentDec ? (
              <EmptyState title={t('decisions.noDecisionEmpty')} />
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {OPTION_META.map((opt) => {
                    const row = currentDec.per_tonne_inr[opt.key]
                    const isBest = currentDec.best_option === opt.key
                    return (
                      <div
                        key={opt.key}
                        style={isBest ? { background: 'var(--bg-best-card)' } : undefined}
                        className={`rounded-xl p-3 text-center flex flex-col justify-between gap-2 border ${
                          isBest
                            ? 'border-[var(--accent-green)]/70 shadow-[0_0_20px_rgba(34,197,94,0.18)]'
                            : 'bg-[var(--bg-subcard)] border-[var(--border-subtle)]'
                        }`}
                      >
                        <div className="space-y-1">
                          {isBest ? (
                            <span className="inline-block rounded-full bg-[var(--accent-green)] px-2.5 py-0.5 text-[10px] font-extrabold uppercase text-[#07150D]">
                              {t('decisions.bestOption')}
                            </span>
                          ) : (
                            <div className="text-[10px] text-[var(--text-muted)]">{t('decisions.perTonneLabel')}</div>
                          )}
                          <div className="text-sm font-bold text-white">{opt.title}</div>
                        </div>

                        <div className="text-[11px] space-y-0.5 text-[var(--text-secondary)] tabular-nums">
                          <div>{opt.gainLabel}: {formatINR(row.gain)}{t('common.perTonne')}</div>
                          <div>{opt.costLabel}: {formatINR(row.cost)}{t('common.perTonne')}</div>
                        </div>

                        <div className="pt-1 border-t border-[var(--border-subtle)]/60 text-sm font-extrabold tabular-nums text-[#15803D] flex items-center justify-center gap-1.5">
                          <span>{t('decisions.netLabel')} {row.net >= 0 ? '+' : ''}{formatINR(row.net)}{t('common.perTonne')}</span>
                          <FormulaTooltip
                            title={t('formula.economicsTitle')}
                            formula={t('formula.economicsExpr')}
                            inputs={[
                              { label: opt.gainLabel, value: `${formatINR(row.gain)}/t` },
                              { label: opt.costLabel, value: `${formatINR(row.cost)}/t` },
                              { label: 'Net', value: `${row.net >= 0 ? '+' : ''}${formatINR(row.net)}/t` },
                            ]}
                            sourceTag="Modelled net-margin economics (regional baling, transport & biomass rates)"
                          />
                        </div>
                      </div>
                    )
                  })}
                </div>

                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subcard)] px-3.5 py-2 text-xs text-center text-[var(--text-secondary)] tabular-nums">
                  {t('decisions.breakEvenPrice')}{' '}
                  <span className="font-bold text-[var(--accent-amber)]">
                    {formatINR(currentDec.break_even_price_per_tonne_inr)}{t('common.perTonne')}
                  </span>
                  {' | '}{t('decisions.recommendedBand')}{' '}
                  <span className="font-bold text-[var(--accent-amber)]">
                    {formatINR(currentDec.price_range_inr.low)} – {formatINR(currentDec.price_range_inr.high)}{t('common.perTonne')}
                  </span>{' '}
                  <span className="text-[var(--text-muted)]">{t('decisions.assumptionNote')}</span>
                </div>

                <VoiceSummaryPlayer
                  title={t('voice.optionsTitle')}
                  text={buildResidueOptionsVoiceSummary({
                    fc,
                    dec: currentDec,
                    selectedDate,
                    mode,
                    lang: i18n.language,
                  })}
                  selectedDate={selectedDate}
                />
              </>
            )}
          </Card>

          {/* Closed Accordions */}
          {sliders && (
            <Accordion title={t('villages.adjustCostsTitle')}>
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-3">
                  {BOUNDS.map((b) => (
                    <SliderField
                      key={b.key}
                      id={`vi-slider-${b.key}`}
                      label={b.label}
                      value={sliders[b.key] ?? b.min}
                      min={b.min}
                      max={b.max}
                      step={b.step}
                      prefix={b.prefix}
                      unit={b.unit}
                      onChange={(val) => handleSliderChange(b.key, val)}
                    />
                  ))}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setOverrideSliders(null)
                      setSimResult(null)
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-pill)] bg-[var(--bg-subcard)] px-3 py-1.5 text-xs font-semibold text-[var(--text-secondary)] hover:text-white"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>{t('decisions.resetBaseline')}</span>
                  </button>
                  {currentDec && (
                    <div className="text-xs font-bold text-[#15803D] tabular-nums">
                      {t('decisions.simulatedBest')} {enumLabel('decisionOption', currentDec.best_option)} ({formatINR(currentDec.per_tonne_inr[currentDec.best_option]?.net)}{t('common.perTonne')})
                    </div>
                  )}
                </div>
              </div>
            </Accordion>
          )}

          <Accordion title={t('villages.economicsChartTitle')}>
            <div className="h-48">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1E372B" vertical={false} />
                  <XAxis dataKey="option" tick={{ fill: '#88A294', fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: '#88A294', fontSize: 11 }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ backgroundColor: '#101C17', borderColor: '#1C3629', borderRadius: 10, fontSize: 12 }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="gain" name={t('decisions.chartGain')} fill="#38BDF8" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="cost" name={t('decisions.chartCost')} fill="#FF8A1F" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="net" name={t('decisions.chartNet')} fill="#22C55E" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Accordion>

          <Accordion title={t('villages.satelliteTrendsTitle')}>
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSeriesTab('ndvi')}
                  className={`rounded-full px-3 py-1 text-[11px] font-semibold border ${
                    seriesTab === 'ndvi'
                      ? 'bg-[#163D27] border-[var(--accent-green)]/50 text-white'
                      : 'bg-[var(--bg-subcard)] border-[var(--border-subtle)] text-[var(--text-muted)]'
                  }`}
                >
                  {t('villages.ndviTab')}
                </button>
                <button
                  type="button"
                  onClick={() => setSeriesTab('weather')}
                  className={`rounded-full px-3 py-1 text-[11px] font-semibold border ${
                    seriesTab === 'weather'
                      ? 'bg-[#122D3D] border-[var(--accent-blue)]/50 text-white'
                      : 'bg-[var(--bg-subcard)] border-[var(--border-subtle)] text-[var(--text-muted)]'
                  }`}
                >
                  {t('villages.weatherTab')}
                </button>
                <FormulaTooltip
                  title={t('formula.ndviTitle')}
                  formula={t('formula.ndviExpr')}
                  inputs={[
                    {
                      label: 'Latest NDVI',
                      value: ndviData.length ? Number(ndviData[ndviData.length - 1].ndvi_mean).toFixed(3) : '—',
                    },
                    { label: 'Pass Date', value: satellitePassDate },
                  ]}
                  sourceTag={`Real Sentinel-2 L2A 5-day NDVI composite (${satellitePassDate}) · Sangrur & Tarn Taran`}
                />
              </div>
              <div className="h-48">
                {seriesTab === 'ndvi' ? (
                  ndviQ.isLoading ? (
                    <Skeleton className="h-full" />
                  ) : ndviData.length === 0 ? (
                    <EmptyState title={t('villages.noNdvi')} />
                  ) : (
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={ndviData}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#1E372B" vertical={false} />
                        <XAxis dataKey="date" tick={{ fill: '#88A294', fontSize: 10 }} axisLine={false} tickLine={false} />
                        <YAxis domain={[0, 1]} tick={{ fill: '#88A294', fontSize: 10 }} axisLine={false} tickLine={false} width={30} />
                        <Tooltip contentStyle={{ backgroundColor: '#101C17', borderColor: '#1C3629', borderRadius: 10, fontSize: 12 }} />
                        {fc?.harvest?.earliest_date && fc?.harvest?.latest_date && (
                          <ReferenceArea x1={fc.harvest.earliest_date} x2={fc.harvest.latest_date} fill="#F5B301" fillOpacity={0.18} />
                        )}
                        <Area type="monotone" dataKey="ndvi_mean" name={t('villages.meanNdvi')} stroke="#22C55E" strokeWidth={2.2} fill="#22C55E" fillOpacity={0.22} connectNulls />
                      </AreaChart>
                    </ResponsiveContainer>
                  )
                ) : weatherQ.isLoading ? (
                  <Skeleton className="h-full" />
                ) : recentWeather.length === 0 ? (
                  <EmptyState title={t('villages.noWeather')} />
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={recentWeather}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#1E372B" vertical={false} />
                      <XAxis dataKey="obs_date" tick={{ fill: '#88A294', fontSize: 10 }} axisLine={false} tickLine={false} />
                      <YAxis tick={{ fill: '#88A294', fontSize: 10 }} axisLine={false} tickLine={false} width={30} />
                      <Tooltip contentStyle={{ backgroundColor: '#101C17', borderColor: '#1C3629', borderRadius: 10, fontSize: 12 }} />
                      <Line type="monotone" dataKey="temp_max_c" name={t('villages.maxTemp')} stroke="#FF8A1F" strokeWidth={2} dot={false} />
                      <Line type="monotone" dataKey="temp_min_c" name={t('villages.minTemp')} stroke="#38BDF8" strokeWidth={2} dot={false} />
                    </LineChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>
          </Accordion>

          {fc && (
            <Accordion title={t('villages.technicalDetailsTitle')}>
              <div className="space-y-2 text-xs">
                <div>
                  <span className="text-[var(--text-muted)]">{t('predictions.modelVersion')}: </span>
                  <strong className="text-white">{fc.model_version}</strong>
                </div>
                <JsonPanel data={fc} title={t('predictions.apiPayloadTitle')} />
              </div>
            </Accordion>
          )}
        </div>
      </div>
    </SunehriShell>
  )
}
