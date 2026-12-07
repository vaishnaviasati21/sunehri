import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { BarChart, Bar, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Flame, Handshake, Info, Sprout } from 'lucide-react'
import { SunehriShell } from '../../components/layout/SunehriShell.jsx'
import { FormulaTooltip } from '../../components/FormulaTooltip.jsx'
import { PageGuideHelp } from '../../components/PageGuideHelp.jsx'
import { VoiceSummaryPlayer } from '../../components/VoiceSummaryPlayer.jsx'
import { SatelliteMap } from '../../components/map/SatelliteMap.jsx'
import { StatusChip } from '../../components/ui/Badges.jsx'
import { ErrorBanner, Skeleton } from '../../components/ui/Feedback.jsx'
import { Accordion, Card, KpiCard, RadialGauge } from '../../components/ui/Primitives.jsx'
import { api } from '../../lib/api.js'
import { useDate } from '../../context/DateContext.jsx'
import { useEnumLabel } from '../../lib/enums.js'
import { formatNumber, formatTonnes } from '../../lib/format.js'
import { buildOfficerOverviewVoiceSummary } from '../../lib/voiceSummaries.js'

export default function CommandCenter() {
  const { t, i18n } = useTranslation()
  const enumLabel = useEnumLabel()
  const navigate = useNavigate()
  const [district, setDistrict] = useState('')
  const [search, setSearch] = useState('')
  const { selectedDate, mode, satellitePassDate, windowStart, windowEnd } = useDate()

  const summaryQ = useQuery({
    queryKey: ['dashboard-summary', selectedDate],
    queryFn: () => api.dashboardSummary({ as_of: selectedDate }),
  })
  const timelineQ = useQuery({ queryKey: ['harvest-timeline'], queryFn: api.harvestTimeline })
  const geoQ = useQuery({
    queryKey: ['villages-geojson', district, selectedDate],
    queryFn: () => api.villagesGeoJson({ district: district || undefined, as_of: selectedDate }),
  })
  const burnSumQ = useQuery({
    queryKey: ['burn-summary', selectedDate],
    queryFn: () => api.burnSummary({ as_of: selectedDate }),
  })
  const matchSumQ = useQuery({ queryKey: ['matches-summary'], queryFn: api.matchesSummary })
  const matchesQ = useQuery({
    queryKey: ['dash-matches', selectedDate],
    queryFn: () => api.matches({ limit: 100, as_of: selectedDate }),
  })

  const summary = summaryQ.data
  const burnSum = burnSumQ.data
  const matchSum = matchSumQ.data

  const filteredGeo =
    geoQ.data && search.trim()
      ? {
          ...geoQ.data,
          features: geoQ.data.features.filter(
            (f) =>
              f.properties.village_name.toLowerCase().includes(search.toLowerCase()) ||
              f.properties.village_id.toLowerCase().includes(search.toLowerCase())
          ),
        }
      : geoQ.data

  const confirmedVillages = new Set(
    (matchesQ.data || [])
      .filter((m) => m.status === 'CONFIRMED' || m.status === 'COMPLETED')
      .map((m) => m.village_id)
  )

  const top5Action = [...(filteredGeo?.features || [])]
    .map((f) => f.properties)
    .filter((v) => !confirmedVillages.has(v.village_id))
    .sort((a, b) => Number(b.expected_straw_tonnes || 0) - Number(a.expected_straw_tonnes || 0))
    .slice(0, 5)

  const burnFreePct = summary ? Math.round(summary.burn_free_share * 1000) / 10 : 0
  const pendingAlerts = burnSum?.by_review_status?.pending ?? burnSum?.total_events ?? 0

  return (
    <SunehriShell
      searchValue={search}
      onSearchChange={setSearch}
      districtFilter={district}
      onDistrictChange={setDistrict}
      provenanceKey="topbar.provenanceModel"
    >
      {summaryQ.error && <ErrorBanner error={summaryQ.error} onRetry={summaryQ.refetch} />}
      <PageGuideHelp pageKey="commandCenter" />

      {/* Satellite overpass / replay banner */}
      <div className="rounded-xl border border-[var(--border-pill)] bg-[var(--bg-subcard)] px-3.5 py-2 flex items-center gap-2 text-xs text-[var(--text-secondary)]">
        <Info className="h-3.5 w-3.5 text-[var(--accent-blue)] shrink-0" aria-hidden="true" />
        <span>
          {mode === 'live'
            ? `Live Satellite Pass: ${summary?.last_satellite_pass || satellitePassDate} (5-Day Window ${windowStart} – ${windowEnd}) · As of ${selectedDate}`
            : `${t('dashboard.pilotReplayBanner')} · Satellite Pass: ${summary?.last_satellite_pass || satellitePassDate} (${selectedDate})`}
        </span>
      </div>

      {/* Row 1: 3 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <KpiCard
          icon={Sprout}
          tone="green"
          value={summary ? formatTonnes(summary.tonnes_expected) : <Skeleton className="h-7 w-20" />}
          label={
            <span className="inline-flex items-center gap-1.5">
              <span>{t('dashboard.expectedStrawEst')}</span>
              <FormulaTooltip
                title={t('formula.residueTitle')}
                formula={t('formula.residueExpr')}
                inputs={[
                  { label: 'Villages', value: summary ? formatNumber(summary.villages_monitored) : '—' },
                  { label: 'Expected', value: summary ? formatTonnes(summary.tonnes_expected) : '—' },
                ]}
                sourceTag="Real 1,078 Sangrur & Tarn Taran villages · Sentinel-2 NDVI + DES crop-yield model"
              />
            </span>
          }
          badge={
            <span className="inline-block rounded-full bg-[#163D27] border border-[#22C55E]/30 px-2 py-0.5 text-[10px] font-semibold text-white">
              {summary
                ? t('dashboard.villagesBadge', { count: formatNumber(summary.villages_monitored) })
                : t('dashboard.pilotBadge')}
            </span>
          }
        />

        <KpiCard
          icon={Handshake}
          tone="blue"
          value={summary ? formatTonnes(summary.tonnes_matched) : <Skeleton className="h-7 w-16" />}
          label={
            <span className="inline-flex items-center gap-1.5">
              <span>{t('dashboard.strawMatched')}</span>
              <FormulaTooltip
                title={t('formula.economicsTitle')}
                formula={t('formula.economicsExpr')}
                inputs={[
                  { label: 'Matched', value: summary ? formatTonnes(summary.tonnes_matched) : '—' },
                ]}
                sourceTag="Simulated logistics & baling-unit economics (modelled rates)"
              />
            </span>
          }
          badge={
            <span className="inline-block rounded-full bg-[#163D27] border border-[#22C55E]/30 px-2 py-0.5 text-[10px] font-semibold text-white">
              {matchSum ? t('dashboard.confirmedBadge', { count: matchSum.by_status?.CONFIRMED || 0 }) : enumLabel('badges', 'simulated')}
            </span>
          }
        />

        <KpiCard
          icon={Flame}
          tone="orange"
          value={burnSum ? formatNumber(pendingAlerts) : <Skeleton className="h-7 w-16" />}
          label={
            <span className="inline-flex items-center gap-1.5">
              <span>{t('dashboard.burnAlertsToReview')}</span>
              <FormulaTooltip
                title={t('formula.burnTitle')}
                formula={t('formula.burnExpr')}
                inputs={[
                  { label: 'Pending', value: burnSum ? formatNumber(pendingAlerts) : '—' },
                  { label: 'Total', value: burnSum ? formatNumber(burnSum.total_events) : '—' },
                ]}
                sourceTag="Real NASA FIRMS (536 Sangrur & Tarn Taran villages) + Sentinel-2 L2A dNBR"
              />
            </span>
          }
          badge={
            <span className="inline-block rounded-full bg-[#3A2510] border border-[#FF8A1F]/35 px-2 py-0.5 text-[10px] font-semibold text-[#FBBF24]">
              {t('dashboard.firmsDnbr', { count: burnSum ? formatNumber(burnSum.total_events) : '—' })}
            </span>
          }
        />
      </div>

      {/* Row 2: Map + Top 5 Villages Needing Action */}
      {summary && (
        <VoiceSummaryPlayer
          title={t('voice.officerTitle')}
          text={buildOfficerOverviewVoiceSummary({
            summary,
            burnSum,
            matchSum,
            selectedDate,
            mode,
            lang: i18n.language,
          })}
          selectedDate={selectedDate}
        />
      )}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
        <Card
          className="lg:col-span-7"
          title={t('dashboard.overviewMapTitle')}
          right={
            <div className="flex flex-wrap items-center gap-3 text-[11px]">
              <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                <span className="h-2 w-2 rounded-full bg-[#38BDF8]" /> {enumLabel('status', 'GROWING')}
              </span>
              <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                <span className="h-2 w-2 rounded-full bg-[#F5B301]" /> {enumLabel('status', 'READY_SOON')}
              </span>
              <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                <span className="h-2 w-2 rounded-full bg-[#22C55E]" /> {enumLabel('status', 'HARVESTED')}
              </span>
            </div>
          }
        >
          {geoQ.isLoading ? (
            <Skeleton className="h-[340px]" />
          ) : (
            <SatelliteMap
              geojson={filteredGeo}
              onSelectFeature={(props) => navigate(`/officer/villages?village=${encodeURIComponent(props.village_id)}`)}
              heightClass="h-[340px]"
            />
          )}
        </Card>

        <Card className="lg:col-span-5" title={t('dashboard.top5NeedingAction')}>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)]">
                  <th className="py-2 font-medium">{t('dashboard.colVillage')}</th>
                  <th className="py-2 font-medium">{t('dashboard.colDistrict')}</th>
                  <th className="py-2 font-medium">{t('dashboard.colStatus')}</th>
                  <th className="py-2 font-medium text-right">{t('dashboard.colEstStraw')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]/50">
                {top5Action.map((v) => (
                  <tr
                    key={v.village_id}
                    onClick={() => navigate(`/officer/villages?village=${encodeURIComponent(v.village_id)}`)}
                    className="cursor-pointer hover:bg-[#14241D]/80"
                  >
                    <td className="py-2.5 pr-2">
                      <div className="font-semibold text-white">{v.village_name}</div>
                      <div className="text-[10px] text-[var(--text-muted)]">{v.village_id}</div>
                    </td>
                    <td className="py-2.5 text-[var(--text-secondary)] whitespace-nowrap">{v.district}</td>
                    <td className="py-2.5 whitespace-nowrap">
                      <StatusChip status={v.harvest_status} />
                    </td>
                    <td className="py-2.5 text-right tabular-nums text-[var(--text-primary)] whitespace-nowrap">
                      {v.expected_straw_tonnes != null
                        ? `${formatNumber(Math.round(v.expected_straw_tonnes))} ${t('common.tonnesUnit')}`
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      {/* Closed Accordions: Harvest Timeline + Additional Indicators */}
      <Accordion title={t('dashboard.viewHarvestTimeline')}>
        <div className="h-48">
          {timelineQ.isLoading ? (
            <Skeleton className="h-full" />
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={timelineQ.data || []} barSize={24}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E372B" vertical={false} />
                <XAxis dataKey="harvest_week" tick={{ fill: '#88A294', fontSize: 10 }} axisLine={false} tickLine={false} />
                <YAxis
                  tick={{ fill: '#88A294', fontSize: 10 }}
                  axisLine={false}
                  tickLine={false}
                  width={76}
                  tickFormatter={(v) => `${formatNumber(v)} ${t('common.tonnesUnit')}`}
                />
                <Tooltip
                  formatter={(v) => [`${formatNumber(v)} ${t('common.tonnesUnit')}`, t('dashboard.strawChartName')]}
                  contentStyle={{ backgroundColor: '#101C17', borderColor: '#1C3629', borderRadius: 10, fontSize: 12 }}
                />
                <Bar dataKey="straw_tonnes_expected" name={t('dashboard.strawChartName')} fill="#22C55E" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </Accordion>

      <Accordion title={t('dashboard.additionalIndicators')}>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subcard)] p-4">
            <div className="text-xs text-[var(--text-muted)]">{t('dashboard.activeFireVillages')}</div>
            <div className="text-2xl font-extrabold tabular-nums text-white mt-1">
              {summary ? formatNumber(summary.high_risk_count) : '—'}
            </div>
            <div className="text-[11px] text-[var(--text-muted)] mt-1">{t('dashboard.estimatedNotVerified')}</div>
          </div>
          <RadialGauge
            value={burnFreePct}
            label={t('dashboard.burnFreeShare')}
            sublabel={t('dashboard.estimatedNotVerified')}
          />
        </div>
      </Accordion>
    </SunehriShell>
  )
}
