import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Map as MapLibreMap, setWorkerUrl } from 'maplibre-gl'
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import 'maplibre-gl/dist/maplibre-gl.css'
import { Check, ChevronDown, Layers, Minus, Plus, RotateCcw, X } from 'lucide-react'
import { useEnumLabel } from '../../lib/enums.js'

setWorkerUrl(maplibreWorkerUrl)

const PUNJAB_BOUNDS = [
  [74.5, 29.7],
  [76.2, 31.6],
]

const ESRI_STYLE = {
  version: 8,
  sources: {
    'esri-satellite': {
      type: 'raster',
      tiles: [
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      ],
      tileSize: 256,
      attribution: 'Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics',
    },
  },
  layers: [
    {
      id: 'esri-satellite-layer',
      type: 'raster',
      source: 'esri-satellite',
      paint: { 'raster-brightness-max': 0.85, 'raster-saturation': -0.1 },
    },
  ],
}

export function normalizeStatus(raw) {
  const s = String(raw || 'GROWING').trim().toUpperCase()
  if (s === 'HARVESTED' || s === 'READY_SOON' || s === 'GROWING' || s === 'BURN' || s === 'ALERT') {
    return s
  }
  if (s.includes('HARVEST')) return 'HARVESTED'
  if (s.includes('READY') || s.includes('SOON')) return 'READY_SOON'
  if (s.includes('BURN') || s.includes('FIRE')) return 'BURN'
  return 'GROWING'
}

export function dotColorForStatus(normStatus) {
  if (normStatus === 'HARVESTED') return '#22C55E'
  if (normStatus === 'READY_SOON') return '#FACC15'
  if (normStatus === 'BURN' || normStatus === 'ALERT') return '#EF4444'
  return '#38BDF8'
}

export function dotColorForBurn(burnStatus) {
  const b = String(burnStatus || 'NONE').trim().toUpperCase()
  if (b === 'HIGH') return '#EF4444'
  if (b === 'MEDIUM') return '#FF8A1F'
  if (b === 'LOW') return '#FACC15'
  return '#22C55E'
}

export function classifyBurnEvent(ev) {
  if (!ev) return 'CLEAR'
  if (ev.review_status === 'false_positive') return 'CLEAR'
  const firePts = Number(ev.evidence?.fire_points || 0)
  const scar = Boolean(ev.evidence?.burn_scar_detected)
  if (ev.confidence === 'HIGH' || ev.review_status === 'flagged' || (scar && firePts >= 2)) {
    return 'CONFIRMED_BURN'
  }
  return 'SUSPECTED_BURN'
}

export function burnColorForSeverity(severity) {
  if (severity === 'CONFIRMED_BURN') return '#DC2626'
  if (severity === 'SUSPECTED_BURN') return '#D97706'
  return '#94A3B8'
}

function inferDistrict(villageId, propsDistrict) {
  if (propsDistrict) return propsDistrict
  const id = String(villageId || '')
  if (id.startsWith('PB-SNG')) return 'Sangrur'
  if (id.startsWith('PB-TTN')) return 'Tarn Taran'
  return 'Punjab'
}

export function buildBurnSources(geojson, burnEvents = [], overlayMode = 'burn_all', selectedBurnEventId = null) {
  const features = geojson?.features || []
  const villageLookup = {}
  for (const f of features) {
    const p = f.properties || {}
    if (p.village_id) {
      villageLookup[p.village_id] = {
        ...p,
        _centroid: extractCentroid(f.geometry, p),
      }
    }
  }

  const severityByVillage = {}
  const eventByVillage = {}
  const allBurnFeatures = []

  for (const ev of burnEvents || []) {
    const severity = classifyBurnEvent(ev)
    const color = burnColorForSeverity(severity)
    const vInfo = villageLookup[ev.village_id] || {}
    const coords = Array.isArray(ev.location?.coordinates) && ev.location.coordinates.length >= 2
      ? [Number(ev.location.coordinates[0]), Number(ev.location.coordinates[1])]
      : vInfo._centroid

    // Track highest severity & richest burn event per village (CONFIRMED_BURN > SUSPECTED_BURN > CLEAR)
    const prev = severityByVillage[ev.village_id]
    if (!prev || severity === 'CONFIRMED_BURN' || (severity === 'SUSPECTED_BURN' && prev === 'CLEAR')) {
      severityByVillage[ev.village_id] = severity
      eventByVillage[ev.village_id] = ev
    }

    if (!coords) continue

    const isSelected = selectedBurnEventId != null && ev.event_id === selectedBurnEventId
    const firePts = Number(ev.evidence?.fire_points || 0)
    allBurnFeatures.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: coords },
      properties: {
        _isBurnMarker: true,
        _severity: severity,
        _isSelected: isSelected ? 1 : 0,
        __dotColor: color,
        _radius: isSelected ? 11 : severity === 'CONFIRMED_BURN' ? Math.min(12, Math.max(7, 6 + firePts * 0.8)) : 7,
        event_id: ev.event_id,
        village_id: ev.village_id,
        village_name: vInfo.village_name || ev.village_id,
        district: inferDistrict(ev.village_id, vInfo.district),
        detected_on: ev.detected_on || '',
        confidence: ev.confidence || 'MEDIUM',
        review_status: ev.review_status || 'pending',
        fire_points: firePts,
        burn_scar_detected: Boolean(ev.evidence?.burn_scar_detected),
        burn_area_ha: Number(ev.evidence?.burn_area_ha || 0),
        source: ev.source || 'NASA FIRMS + Sentinel-2 L2A',
        frp: ev.evidence?.frp ?? null,
        dnbr: ev.evidence?.dnbr ?? null,
      },
    })
  }

  let visibleBurnFeatures = allBurnFeatures
  if (overlayMode === 'none') {
    visibleBurnFeatures = []
  } else if (overlayMode === 'burn_confirmed') {
    visibleBurnFeatures = allBurnFeatures.filter((f) => f.properties._severity === 'CONFIRMED_BURN')
  } else if (overlayMode === 'burn_suspected') {
    visibleBurnFeatures = allBurnFeatures.filter((f) => f.properties._severity === 'SUSPECTED_BURN')
  } else if (overlayMode === 'burn_all') {
    visibleBurnFeatures = allBurnFeatures.filter((f) => f.properties._severity !== 'CLEAR')
  }

  const polygonFeatures = []
  const villageDotFeatures = []

  for (const f of features) {
    const rawProps = f.properties || {}
    const vSeverity = severityByVillage[rawProps.village_id] || 'CLEAR'
    const vEv = eventByVillage[rawProps.village_id] || null
    const vColor = burnColorForSeverity(vSeverity)
    const props = {
      ...rawProps,
      _isBurnMarker: true,
      _severity: vSeverity,
      __dotColor: vColor,
      _dotOpacity: vSeverity === 'CLEAR' ? 0.45 : 0.9,
      district: inferDistrict(rawProps.village_id, rawProps.district),
      ...(vEv
        ? {
            event_id: vEv.event_id,
            detected_on: vEv.detected_on || '',
            confidence: vEv.confidence || 'MEDIUM',
            review_status: vEv.review_status || 'pending',
            fire_points: Number(vEv.evidence?.fire_points || 0),
            burn_scar_detected: Boolean(vEv.evidence?.burn_scar_detected),
            burn_area_ha: Number(vEv.evidence?.burn_area_ha || 0),
            source: vEv.source || 'NASA FIRMS + Sentinel-2 L2A',
            frp: vEv.evidence?.frp ?? null,
            dnbr: vEv.evidence?.dnbr ?? null,
          }
        : {}),
    }
    const gType = f.geometry?.type
    if (gType === 'Polygon' || gType === 'MultiPolygon') {
      polygonFeatures.push({
        type: 'Feature',
        geometry: f.geometry,
        properties: {
          ...props,
          __dotColor: vSeverity === 'CLEAR' ? '#1F3A2D' : vColor,
        },
      })
    }
    if (overlayMode === 'burn_villages') {
      const centerPt = extractCentroid(f.geometry, rawProps)
      if (centerPt) {
        villageDotFeatures.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: centerPt },
          properties: props,
        })
      }
    }
  }

  return {
    polygons: { type: 'FeatureCollection', features: polygonFeatures },
    dots: { type: 'FeatureCollection', features: villageDotFeatures },
    burnMarkers: { type: 'FeatureCollection', features: visibleBurnFeatures },
  }
}

function centroidOfRing(ring) {
  if (!Array.isArray(ring) || ring.length === 0) return null
  let sx = 0
  let sy = 0
  let n = 0
  for (const pt of ring) {
    if (Array.isArray(pt) && pt.length >= 2) {
      const x = Number(pt[0])
      const y = Number(pt[1])
      if (Number.isFinite(x) && Number.isFinite(y)) {
        sx += x
        sy += y
        n += 1
      }
    }
  }
  return n > 0 ? [sx / n, sy / n] : null
}

function extractCentroid(geometry, props) {
  if (geometry) {
    if (geometry.type === 'Point' && Array.isArray(geometry.coordinates) && geometry.coordinates.length >= 2) {
      const x = Number(geometry.coordinates[0])
      const y = Number(geometry.coordinates[1])
      if (Number.isFinite(x) && Number.isFinite(y)) return [x, y]
    }
    if (geometry.type === 'Polygon' && Array.isArray(geometry.coordinates)) {
      const c = centroidOfRing(geometry.coordinates[0])
      if (c) return c
    }
    if (geometry.type === 'MultiPolygon' && Array.isArray(geometry.coordinates)) {
      const c = centroidOfRing(geometry.coordinates[0]?.[0])
      if (c) return c
    }
  }
  const lon = Number(props?.lon ?? props?.lng ?? props?.centroid_lon)
  const lat = Number(props?.lat ?? props?.centroid_lat)
  if (Number.isFinite(lon) && Number.isFinite(lat)) return [lon, lat]
  return null
}

export function buildNormalizedSources(geojson, overlayMode = 'all') {
  const features = geojson?.features || []
  const polygonFeatures = []
  const dotFeatures = []

  for (const f of features) {
    const rawProps = f.properties || {}
    const normStatus = normalizeStatus(rawProps.harvest_status ?? rawProps.status)
    const burnStatus = String(rawProps.burn_status || 'NONE').trim().toUpperCase()
    const dotColor =
      overlayMode === 'burn' ? dotColorForBurn(burnStatus) : dotColorForStatus(normStatus)
    const props = {
      ...rawProps,
      _norm_status: normStatus,
      _burn_status: burnStatus,
      __dotColor: dotColor,
    }
    const gType = f.geometry?.type
    if (gType === 'Polygon' || gType === 'MultiPolygon') {
      polygonFeatures.push({
        type: 'Feature',
        geometry: f.geometry,
        properties: props,
      })
    }
    const centerPt = extractCentroid(f.geometry, rawProps)
    if (centerPt) {
      dotFeatures.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: centerPt },
        properties: props,
      })
    }
  }

  let activeDots = dotFeatures
  if (overlayMode === 'top5') {
    activeDots = [...dotFeatures]
      .sort((a, b) => Number(b.properties?.expected_straw_tonnes || 0) - Number(a.properties?.expected_straw_tonnes || 0))
      .slice(0, 5)
  }

  return {
    polygons: { type: 'FeatureCollection', features: polygonFeatures },
    dots: { type: 'FeatureCollection', features: activeDots },
  }
}

export function SatelliteMap({
  mode = 'harvest',
  center = [75.35, 30.65],
  zoom = 8.2,
  geojson = null,
  points = [],
  routes = [],
  burnEvents = [],
  selectedBurnEventId = null,
  onSelectFeature = null,
  onSelectBurnEvent = null,
  heightClass = 'h-[360px]',
  legend = [],
  initialOverlayMode = 'all',
}) {
  const { t } = useTranslation()
  const enumLabel = useEnumLabel()
  const containerRef = useRef(null)
  const mapRef = useRef(null)
  const dropdownRef = useRef(null)
  const listenersBoundRef = useRef(false)
  const boundsFittedRef = useRef(false)
  const styleReadyRef = useRef(false)

  const isBurnMode = mode === 'burn'
  const [overlayMode, setOverlayMode] = useState(isBurnMode ? 'burn_all' : initialOverlayMode)
  const [overlayMenuOpen, setOverlayMenuOpen] = useState(false)
  const [hoverInfo, setHoverInfo] = useState(null)
  const [pinnedInfo, setPinnedInfo] = useState(null)

  const latestGeojsonRef = useRef(geojson)
  const latestPointsRef = useRef(points)
  const latestRoutesRef = useRef(routes)
  const latestBurnEventsRef = useRef(burnEvents)
  const latestSelectedBurnIdRef = useRef(selectedBurnEventId)
  const latestModeRef = useRef(mode)
  const overlayModeRef = useRef(overlayMode)
  const onSelectFeatureRef = useRef(onSelectFeature)
  const onSelectBurnEventRef = useRef(onSelectBurnEvent)

  latestGeojsonRef.current = geojson
  latestPointsRef.current = points
  latestRoutesRef.current = routes
  latestBurnEventsRef.current = burnEvents
  latestSelectedBurnIdRef.current = selectedBurnEventId
  latestModeRef.current = mode
  overlayModeRef.current = overlayMode
  onSelectFeatureRef.current = onSelectFeature
  onSelectBurnEventRef.current = onSelectBurnEvent

  useEffect(() => {
    if (!overlayMenuOpen) return
    const onDocClick = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setOverlayMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', onDocClick)
    return () => document.removeEventListener('mousedown', onDocClick)
  }, [overlayMenuOpen])

  const ensureSourcesAndLayers = (map) => {
    if (!map || !styleReadyRef.current) return false

    const activeOverlayMode = overlayModeRef.current
    const activeMapMode = latestModeRef.current
    const burnActive = activeMapMode === 'burn'

    const sources = burnActive
      ? buildBurnSources(
          latestGeojsonRef.current,
          latestBurnEventsRef.current,
          activeOverlayMode,
          latestSelectedBurnIdRef.current
        )
      : {
          ...buildNormalizedSources(latestGeojsonRef.current, activeOverlayMode),
          burnMarkers: { type: 'FeatureCollection', features: [] },
        }

    if (!map.getSource('sunehri-polygons')) {
      map.addSource('sunehri-polygons', { type: 'geojson', data: sources.polygons })
    } else {
      map.getSource('sunehri-polygons').setData(sources.polygons)
    }

    if (!map.getLayer('sunehri-polygons-fill')) {
      map.addLayer({
        id: 'sunehri-polygons-fill',
        type: 'fill',
        source: 'sunehri-polygons',
        paint: {
          'fill-color': ['get', '__dotColor'],
          'fill-opacity': 0.35,
        },
      })
    }
    if (!map.getLayer('sunehri-polygons-line')) {
      map.addLayer({
        id: 'sunehri-polygons-line',
        type: 'line',
        source: 'sunehri-polygons',
        paint: { 'line-color': '#E6F2EA', 'line-width': 0.7, 'line-opacity': 0.5 },
      })
    }

    if (!map.getSource('sunehri-routes')) {
      map.addSource('sunehri-routes', {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features: (latestRoutesRef.current || []).map((r) => ({
            type: 'Feature',
            geometry: { type: 'LineString', coordinates: r.coordinates },
            properties: {},
          })),
        },
      })
    }
    if (!map.getLayer('sunehri-routes-line')) {
      map.addLayer({
        id: 'sunehri-routes-line',
        type: 'line',
        source: 'sunehri-routes',
        paint: {
          'line-color': '#F5B301',
          'line-width': 2.5,
          'line-dasharray': [2, 1.5],
        },
      })
    }

    if (!map.getSource('sunehri-village-dots')) {
      map.addSource('sunehri-village-dots', { type: 'geojson', data: sources.dots })
    } else {
      map.getSource('sunehri-village-dots').setData(sources.dots)
    }

    if (!map.getLayer('sunehri-village-dots-circle')) {
      map.addLayer({
        id: 'sunehri-village-dots-circle',
        type: 'circle',
        source: 'sunehri-village-dots',
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, 6, 10, 9, 14, 13],
          'circle-color': ['get', '__dotColor'],
          'circle-opacity': 1,
          'circle-stroke-width': 1.5,
          'circle-stroke-color': '#0F172A',
        },
      })
    }

    if (!map.getLayer('sunehri-village-dots-labels')) {
      map.addLayer({
        id: 'sunehri-village-dots-labels',
        type: 'symbol',
        source: 'sunehri-village-dots',
        layout: {
          'text-field': ['get', 'village_name'],
          'text-size': 11,
          'text-offset': [0, 1.3],
          'text-anchor': 'top',
          visibility: 'none',
        },
        paint: {
          'text-color': '#FFFFFF',
          'text-halo-color': '#0B1411',
          'text-halo-width': 1.5,
        },
      })
    }

    if (!map.getSource('sunehri-points')) {
      map.addSource('sunehri-points', {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features: (latestPointsRef.current || []).map((p) => ({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
            properties: { color: p.color || '#EF4444', radius: p.radius || 7, label: p.label || '' },
          })),
        },
      })
    }
    if (!map.getLayer('sunehri-points-circle')) {
      map.addLayer({
        id: 'sunehri-points-circle',
        type: 'circle',
        source: 'sunehri-points',
        paint: {
          'circle-radius': ['coalesce', ['get', 'radius'], 7],
          'circle-color': ['coalesce', ['get', 'color'], '#EF4444'],
          'circle-stroke-width': 2,
          'circle-stroke-color': '#FFFFFF',
          'circle-opacity': 0.95,
        },
      })
    }

    if (!map.getSource('sunehri-burn-markers')) {
      map.addSource('sunehri-burn-markers', { type: 'geojson', data: sources.burnMarkers })
    } else {
      map.getSource('sunehri-burn-markers').setData(sources.burnMarkers)
    }

    if (!map.getLayer('sunehri-burn-pulse')) {
      map.addLayer({
        id: 'sunehri-burn-pulse',
        type: 'circle',
        source: 'sunehri-burn-markers',
        filter: ['any', ['==', ['get', '_severity'], 'CONFIRMED_BURN'], ['==', ['get', '_isSelected'], 1]],
        paint: {
          'circle-radius': ['+', ['coalesce', ['get', '_radius'], 8], 7],
          'circle-color': ['case', ['==', ['get', '_isSelected'], 1], '#38BDF8', '#DC2626'],
          'circle-opacity': ['case', ['==', ['get', '_isSelected'], 1], 0.28, 0.2],
          'circle-stroke-width': ['case', ['==', ['get', '_isSelected'], 1], 2, 1.5],
          'circle-stroke-color': ['case', ['==', ['get', '_isSelected'], 1], '#38BDF8', '#DC2626'],
          'circle-stroke-opacity': 0.8,
        },
      })
    }

    if (!map.getLayer('sunehri-burn-markers-circle')) {
      map.addLayer({
        id: 'sunehri-burn-markers-circle',
        type: 'circle',
        source: 'sunehri-burn-markers',
        paint: {
          'circle-radius': ['coalesce', ['get', '_radius'], 8],
          'circle-color': ['get', '__dotColor'],
          'circle-opacity': 0.96,
          'circle-stroke-width': ['case', ['==', ['get', '_isSelected'], 1], 2.5, 1.8],
          'circle-stroke-color': ['case', ['==', ['get', '_isSelected'], 1], '#FFFFFF', '#0B1411'],
        },
      })
    }

    // Apply overlayMode visibility & styling
    const hideAll = activeOverlayMode === 'none'
    const isTop5 = !burnActive && activeOverlayMode === 'top5'

    map.setLayoutProperty('sunehri-polygons-fill', 'visibility', hideAll || isTop5 ? 'none' : 'visible')
    map.setLayoutProperty('sunehri-polygons-line', 'visibility', hideAll || isTop5 ? 'none' : 'visible')
    map.setLayoutProperty(
      'sunehri-village-dots-circle',
      'visibility',
      hideAll || (burnActive && activeOverlayMode !== 'burn_villages') ? 'none' : 'visible'
    )
    map.setLayoutProperty('sunehri-village-dots-labels', 'visibility', isTop5 ? 'visible' : 'none')
    map.setLayoutProperty('sunehri-burn-pulse', 'visibility', burnActive && !hideAll ? 'visible' : 'none')
    map.setLayoutProperty('sunehri-burn-markers-circle', 'visibility', burnActive && !hideAll ? 'visible' : 'none')
    map.setLayoutProperty('sunehri-points-circle', 'visibility', burnActive ? 'none' : 'visible')

    if (burnActive) {
      map.setPaintProperty('sunehri-polygons-fill', 'fill-opacity', 0.16)
      map.setPaintProperty('sunehri-village-dots-circle', 'circle-radius', [
        'interpolate',
        ['linear'],
        ['zoom'],
        5,
        4.5,
        10,
        6.5,
        14,
        9,
      ])
      map.setPaintProperty('sunehri-village-dots-circle', 'circle-opacity', ['coalesce', ['get', '_dotOpacity'], 0.55])
      map.setPaintProperty('sunehri-village-dots-circle', 'circle-stroke-width', 1)
      map.setPaintProperty('sunehri-village-dots-circle', 'circle-stroke-color', '#0F172A')
    } else if (isTop5) {
      map.setPaintProperty('sunehri-village-dots-circle', 'circle-radius', 11)
      map.setPaintProperty('sunehri-village-dots-circle', 'circle-opacity', 1)
      map.setPaintProperty('sunehri-village-dots-circle', 'circle-stroke-width', 2.5)
      map.setPaintProperty('sunehri-village-dots-circle', 'circle-stroke-color', '#FACC15')
    } else {
      map.setPaintProperty('sunehri-polygons-fill', 'fill-opacity', 0.35)
      map.setPaintProperty('sunehri-village-dots-circle', 'circle-radius', [
        'interpolate',
        ['linear'],
        ['zoom'],
        5,
        6,
        10,
        9,
        14,
        13,
      ])
      map.setPaintProperty('sunehri-village-dots-circle', 'circle-opacity', 1)
      map.setPaintProperty('sunehri-village-dots-circle', 'circle-stroke-width', 1.5)
      map.setPaintProperty('sunehri-village-dots-circle', 'circle-stroke-color', '#0F172A')
    }

    // Keep village dots & labels on top
    map.moveLayer('sunehri-village-dots-circle')
    map.moveLayer('sunehri-village-dots-labels')
    map.moveLayer('sunehri-points-circle')
    map.moveLayer('sunehri-burn-pulse')
    map.moveLayer('sunehri-burn-markers-circle')

    if (!listenersBoundRef.current) {
      listenersBoundRef.current = true
      const pickTopFeature = (e, fallbackFeature) => {
        if (map.getLayer('sunehri-burn-markers-circle')) {
          const topHits = map.queryRenderedFeatures(e.point, {
            layers: ['sunehri-burn-markers-circle'],
          })
          if (topHits && topHits.length > 0 && topHits[0]?.properties) {
            return topHits[0]
          }
        }
        return fallbackFeature
      }
      for (const layerId of ['sunehri-burn-markers-circle', 'sunehri-village-dots-circle', 'sunehri-polygons-fill']) {
        map.on('mousemove', layerId, (e) => {
          const f = pickTopFeature(e, e.features?.[0])
          if (f?.properties) {
            map.getCanvas().style.cursor = 'pointer'
            setHoverInfo(f.properties)
          }
        })
        map.on('mouseleave', layerId, () => {
          map.getCanvas().style.cursor = ''
          setHoverInfo(null)
        })
        map.on('click', layerId, (e) => {
          const f = pickTopFeature(e, e.features?.[0])
          if (f?.properties) {
            setPinnedInfo(f.properties)
            if (f.properties.event_id && onSelectBurnEventRef.current) {
              onSelectBurnEventRef.current(f.properties.event_id, f.properties)
            }
            if (onSelectFeatureRef.current) {
              onSelectFeatureRef.current(f.properties)
            }
          }
        })
      }
    }

    if (!boundsFittedRef.current) {
      boundsFittedRef.current = true
      map.fitBounds(PUNJAB_BOUNDS, { padding: 28, duration: 0 })
    }

    map.resize()
    map.triggerRepaint()
    return true
  }

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return
    const map = new MapLibreMap({
      container: containerRef.current,
      style: ESRI_STYLE,
      center,
      zoom,
      attributionControl: false,
    })
    mapRef.current = map

    const onReady = () => {
      styleReadyRef.current = true
      ensureSourcesAndLayers(map)
    }

    map.on('style.load', onReady)
    map.on('load', onReady)

    const ro = new ResizeObserver(() => {
      map.resize()
    })
    ro.observe(containerRef.current)

    return () => {
      ro.disconnect()
      styleReadyRef.current = false
      listenersBoundRef.current = false
      boundsFittedRef.current = false
      map.remove()
      mapRef.current = null
    }
  }, [])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !styleReadyRef.current) return
    ensureSourcesAndLayers(map)

    if (!isBurnMode) {
      const { dots } = buildNormalizedSources(geojson, overlayMode)
      if (overlayMode === 'all' && dots.features.length === 1) {
        const coords = dots.features[0].geometry.coordinates
        if (Array.isArray(coords) && coords.length >= 2) {
          map.flyTo({ center: coords, zoom: 12 })
        }
      }
    }
  }, [geojson, overlayMode, burnEvents, selectedBurnEventId, mode])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const src = map.getSource('sunehri-points')
    if (src) {
      src.setData({
        type: 'FeatureCollection',
        features: (points || []).map((p) => ({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
          properties: { color: p.color || '#EF4444', radius: p.radius || 7, label: p.label || '' },
        })),
      })
      if (map.getLayer('sunehri-points-circle')) {
        map.moveLayer('sunehri-points-circle')
      }
      map.triggerRepaint()
    }
  }, [points])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const src = map.getSource('sunehri-routes')
    if (src) {
      src.setData({
        type: 'FeatureCollection',
        features: (routes || []).map((r) => ({
          type: 'Feature',
          geometry: { type: 'LineString', coordinates: r.coordinates },
          properties: {},
        })),
      })
      map.triggerRepaint()
    }
  }, [routes])

  const activePopup = pinnedInfo || hoverInfo
  const activeStatus = activePopup ? normalizeStatus(activePopup.harvest_status) : null
  const badgeColor = activePopup?._isBurnMarker
    ? burnColorForSeverity(activePopup._severity)
    : dotColorForStatus(activeStatus)

  const overlayOptions = isBurnMode
    ? [
        { id: 'burn_all', label: 'All Burn Alerts' },
        { id: 'burn_confirmed', label: 'Confirmed Burns Only' },
        { id: 'burn_suspected', label: 'Suspected / Review' },
        { id: 'burn_villages', label: 'All Villages (Burn Status)' },
        { id: 'none', label: 'Hide Overlay' },
      ]
    : [
        { id: 'all', label: t('map.overlayAll') },
        { id: 'top5', label: t('map.overlayTop5') },
        { id: 'burn', label: t('map.overlayBurn') },
        { id: 'none', label: t('map.overlayHide') },
      ]
  const activeOptionLabel = overlayOptions.find((o) => o.id === overlayMode)?.label || t('map.overlayLabel')

  const effectiveLegend =
    legend.length > 0
      ? legend
      : isBurnMode
        ? [
            { color: '#DC2626', label: 'Confirmed Burn' },
            { color: '#D97706', label: 'Suspected / Review' },
            ...(overlayMode === 'burn_villages' ? [{ color: '#94A3B8', label: 'No Burn / Clear' }] : []),
          ]
        : []

  return (
    <div className={`sunehri-map-box relative w-full ${heightClass} rounded-xl overflow-hidden border border-[#1F3A2D] bg-[#0B1411]`}>
      <div ref={containerRef} className="h-full w-full" aria-label={t('map.ariaLabel')} />
      <img
        src="/map-paddy-overlay.jpg"
        alt=""
        aria-hidden="true"
        className="pointer-events-none select-none hidden sm:block"
        style={{
          position: 'absolute',
          bottom: '28px',
          right: '12px',
          width: '220px',
          zIndex: 10,
          border: '4px solid #F5F0E6',
          borderRadius: '8px',
          boxShadow: '0 8px 16px rgba(0, 0, 0, 0.15)',
        }}
      />

      {/* Top-Left Map Overlay Dropdown + Optional Legend */}
      <div className="absolute top-3 left-3 z-20 flex flex-wrap items-center gap-2">
        <div ref={dropdownRef} className="relative">
          <button
            type="button"
            onClick={() => setOverlayMenuOpen((v) => !v)}
            aria-expanded={overlayMenuOpen}
            aria-haspopup="menu"
            style={{ backgroundColor: '#12301F', color: '#FFFFFF', borderColor: '#D99A00' }}
            className="sunehri-keep-white inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-semibold text-white shadow-lg hover:brightness-110 transition-all"
          >
            <Layers className="h-3.5 w-3.5 text-[#F5C84C]" aria-hidden="true" />
            <span className="sunehri-keep-white text-white">{t('map.overlayLabel')}: {activeOptionLabel}</span>
            <ChevronDown className="h-3.5 w-3.5 text-white/80" aria-hidden="true" />
          </button>

          {overlayMenuOpen && (
            <div
              role="menu"
              style={{ backgroundColor: '#F5F2E8', color: '#12301F', borderColor: '#D4CBB3' }}
              className="absolute left-0 mt-1.5 w-56 rounded-xl border shadow-2xl py-1 z-30"
            >
              {overlayOptions.map((opt) => {
                const isActive = opt.id === overlayMode
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={isActive}
                    onClick={() => {
                      setOverlayMode(opt.id)
                      setOverlayMenuOpen(false)
                    }}
                    style={{
                      backgroundColor: isActive ? '#12301F' : 'transparent',
                      color: isActive ? '#FFFFFF' : '#12301F',
                    }}
                    className="w-full px-3 py-2 text-left text-xs font-semibold flex items-center justify-between gap-2 hover:bg-[#EAE2D0] transition-colors"
                  >
                    <span>{opt.label}</span>
                    {isActive && <Check className="h-3.5 w-3.5 text-[#F5C84C] shrink-0" aria-hidden="true" />}
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {effectiveLegend.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 rounded-lg bg-[#0B1411]/88 backdrop-blur-md border border-[#1F3A2D] px-3 py-1.5 text-[11px]">
            {effectiveLegend.map((item) => (
              <span key={item.label} className="inline-flex items-center gap-1.5 text-[#DCECE2]">
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: item.color }} />
                <span>{item.label}</span>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Zoom controls */}
      <div className="absolute left-3 bottom-8 z-10 flex flex-col gap-1">
        <button
          type="button"
          aria-label={t('map.zoomIn')}
          title={t('map.zoomIn')}
          onClick={() => mapRef.current?.zoomIn()}
          className="h-8 w-8 rounded-lg bg-[#101C17]/90 border border-[#1F3A2D] text-[#E6F2EA] flex items-center justify-center hover:bg-[#162920]"
        >
          <Plus className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label={t('map.zoomOut')}
          title={t('map.zoomOut')}
          onClick={() => mapRef.current?.zoomOut()}
          className="h-8 w-8 rounded-lg bg-[#101C17]/90 border border-[#1F3A2D] text-[#E6F2EA] flex items-center justify-center hover:bg-[#162920]"
        >
          <Minus className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label={t('map.resetView')}
          title={t('map.resetView')}
          onClick={() => mapRef.current?.fitBounds(PUNJAB_BOUNDS, { padding: 28 })}
          className="h-8 w-8 rounded-lg bg-[#101C17]/90 border border-[#1F3A2D] text-[#E6F2EA] flex items-center justify-center hover:bg-[#162920]"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Interactive Village / Burn Alert Hover / Click Popup */}
      {activePopup && (
        <div
          className="sunehri-map-popup absolute top-3 right-3 z-20 w-68 rounded-xl border border-[#D99A00] px-3.5 py-2.5 text-xs shadow-2xl"
          style={{ backgroundColor: 'rgba(11, 20, 17, 0.95)', color: '#FFFFFF' }}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="sunehri-keep-white font-bold text-white truncate" style={{ color: '#FFFFFF' }}>
                {activePopup.village_name || activePopup.village_id}
              </div>
              <div className="text-[11px] text-[#A9C2B3]">
                {activePopup.district} · {activePopup.village_id}
              </div>
            </div>
            {pinnedInfo && (
              <button
                type="button"
                onClick={() => setPinnedInfo(null)}
                aria-label="Close popup"
                className="h-5 w-5 rounded flex items-center justify-center text-[#A9C2B3] hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {isBurnMode || activePopup._isBurnMarker ? (
            <>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold text-white"
                  style={{ backgroundColor: badgeColor }}
                >
                  {activePopup._severity === 'CONFIRMED_BURN'
                    ? 'Confirmed Burn'
                    : activePopup._severity === 'SUSPECTED_BURN'
                      ? 'Suspected / Review'
                      : 'No Burn Detected'}
                </span>
                {activePopup.review_status && (
                  <span className="rounded-full border border-white/15 bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-[#E6F2EA]">
                    {enumLabel('reviewStatus', activePopup.review_status)}
                  </span>
                )}
              </div>

              <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] tabular-nums border-t border-white/10 pt-1.5">
                <div>
                  <span className="text-[#8FA699]">Detected: </span>
                  <span className="sunehri-keep-white text-white font-semibold" style={{ color: '#FFFFFF' }}>
                    {activePopup.detected_on || '—'}
                  </span>
                </div>
                <div>
                  <span className="text-[#8FA699]">Confidence: </span>
                  <span className="sunehri-keep-white text-white font-semibold" style={{ color: '#FFFFFF' }}>
                    {activePopup.confidence ? enumLabel('confidence', activePopup.confidence) : '—'}
                  </span>
                </div>
                <div>
                  <span className="text-[#8FA699]">FIRMS / dNBR: </span>
                  <span className="text-[#FCD34D] font-semibold">
                    {activePopup.frp != null
                      ? `${activePopup.frp} MW`
                      : `${activePopup.fire_points ?? 0} pts`}
                    {activePopup.dnbr != null
                      ? ` · dNBR ${activePopup.dnbr}`
                      : activePopup.burn_scar_detected
                        ? ' · Scar'
                        : ''}
                  </span>
                </div>
                <div>
                  <span className="text-[#8FA699]">Burn Area: </span>
                  <span className="text-[#FCA5A5] font-semibold">
                    {activePopup.burn_area_ha != null ? `${Number(activePopup.burn_area_ha).toFixed(1)} ha` : '—'}
                  </span>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="mt-2 flex items-center gap-2">
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold"
                  style={{ backgroundColor: badgeColor, color: '#0B1411' }}
                >
                  {enumLabel('status', activeStatus)}
                </span>
                {activePopup.days_to_harvest != null && (
                  <span
                    className="text-[11px] font-semibold tabular-nums text-[#FCD34D]"
                    style={{ color: '#FDE047' }}
                  >
                    {activePopup.days_to_harvest >= 0
                      ? `${activePopup.days_to_harvest}d to harvest`
                      : `${Math.abs(activePopup.days_to_harvest)}d post-harvest`}
                  </span>
                )}
              </div>

              <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] tabular-nums border-t border-white/10 pt-1.5">
                <div>
                  <span className="text-[#8FA699]">Expected: </span>
                  <span className="text-white font-semibold" style={{ color: '#FFFFFF' }}>
                    {activePopup.expected_harvest_date || '—'}
                  </span>
                </div>
                <div>
                  <span className="text-[#8FA699]">Residue: </span>
                  <span className="text-[#86EFAC] font-semibold" style={{ color: '#86EFAC' }}>
                    {activePopup.expected_straw_tonnes != null
                      ? `${Number(activePopup.expected_straw_tonnes).toFixed(1)} t`
                      : '—'}
                  </span>
                </div>
                <div className="col-span-2">
                  <span className="text-[#8FA699]">5d NDVI: </span>
                  <span className="text-white font-semibold" style={{ color: '#FFFFFF' }}>
                    {activePopup.ndvi_mean != null ? Number(activePopup.ndvi_mean).toFixed(3) : '—'}
                  </span>
                  {activePopup.ndvi_obs_date && (
                    <span className="text-[#8FA699]"> ({activePopup.ndvi_obs_date})</span>
                  )}
                </div>
                {(Number(activePopup.burn_count || 0) > 0 || overlayMode === 'burn') && (
                  <div className="col-span-2">
                    <span className="text-[#8FA699]">Burn Status: </span>
                    <span
                      className="font-semibold"
                      style={{ color: dotColorForBurn(activePopup.burn_status) }}
                    >
                      {activePopup.burn_status || 'NONE'} ({activePopup.burn_count || 0} alerts)
                    </span>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}
