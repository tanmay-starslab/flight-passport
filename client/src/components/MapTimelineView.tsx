import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import {
  ArrowCounterClockwise,
  CaretLeft,
  CaretRight,
  Globe,
  MapTrifold,
  Minus,
  NavigationArrow,
  Pause,
  Play,
  Plus,
} from '@phosphor-icons/react';
import { formatDuration, getAirline, getAirport } from '@shared/airports';
import { buildPlaybackSchedule, locateTimeInSchedule } from '@shared/pacing';
import { computePassportStats } from '@shared/stats';
import type { Airport, FlightRecord, GlobeMapStyle } from '@shared/types';
import {
  AIRPLANE_ICON_PIXEL_RATIO,
  GLOBE_STYLE_OPTIONS,
  buildGeodesicGeometry,
  buildPartialGeodesic,
  computeLegCamera,
  createAirplaneIconData,
  getMapStyleSpec,
  getRouteColors,
  lerpLon,
} from '../globe/globeStyles';

interface MapTimelineViewProps {
  flights: FlightRecord[];
  allYears: number[];
  yearFilter: number | 'all';
  onYearFilterChange: (yr: number | 'all') => void;
  darkMode: boolean;
}

function formatMonthYear(dateStr: string): string {
  const [y, m] = dateStr.split('-').map(Number);
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  if (!y || !m || m < 1 || m > 12) return dateStr;
  return `${months[m - 1]} ${y}`;
}

function emptyFC(): GeoJSON.FeatureCollection {
  return { type: 'FeatureCollection', features: [] };
}

export function MapTimelineView({
  flights,
  allYears,
  yearFilter,
  onYearFilterChange,
  darkMode,
}: MapTimelineViewProps) {
  const confirmedFlights = useMemo(
    () =>
      [...flights]
        .filter((f) => f.status !== 'cancelled')
        .sort((a, b) => a.date.localeCompare(b.date)),
    [flights]
  );

  const stats = useMemo(
    () => computePassportStats(confirmedFlights, yearFilter),
    [confirmedFlights, yearFilter]
  );

  const schedule = useMemo(
    () => buildPlaybackSchedule(confirmedFlights, 1.8, 0, 0),
    [confirmedFlights]
  );

  const [mapStyle, setMapStyle] = useState<GlobeMapStyle>(darkMode ? 'satellite' : 'satellite');
  const [globeMode, setGlobeMode] = useState<boolean>(true);
  const [followPlane, setFollowPlane] = useState<boolean>(true);
  const [elapsedSec, setElapsedSec] = useState<number>(schedule.flightWindowSec);
  const [playing, setPlaying] = useState<boolean>(false);
  const [speed, setSpeed] = useState<number>(1);
  const [styleReadyVersion, setStyleReadyVersion] = useState<number>(0);

  const pos = useMemo(
    () => locateTimeInSchedule(schedule, elapsedSec),
    [schedule, elapsedSec]
  );
  const isAtEnd = elapsedSec >= schedule.flightWindowSec - 0.01 && confirmedFlights.length > 0;

  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const camRef = useRef<{ lon: number; lat: number; zoom: number; pitch: number }>({
    lon: 46,
    lat: 30,
    zoom: 1.55,
    pitch: 14,
  });
  const followPlaneRef = useRef(followPlane);
  followPlaneRef.current = followPlane;

  const mapStyleRef = useRef(mapStyle);
  mapStyleRef.current = mapStyle;
  const globeModeRef = useRef(globeMode);
  globeModeRef.current = globeMode;

  const attachFlightLayers = useCallback((map: maplibregl.Map, styleId: GlobeMapStyle) => {
    const colors = getRouteColors(styleId);

    try {
      map.setProjection({ type: globeModeRef.current ? 'globe' : 'mercator' });
    } catch {
      // older fallback guard
    }

    try {
      map.setSky({
        'sky-color': colors.skyColor,
        'horizon-color': colors.horizonColor,
        'fog-color': colors.fogColor,
        'atmosphere-blend': globeModeRef.current ? colors.atmosphereBlend : 0,
      });
    } catch {
      // ignore if style lacks sky support
    }

    if (!map.hasImage('plane-icon')) {
      const iconData = createAirplaneIconData(colors.activeInner);
      map.addImage('plane-icon', iconData, { pixelRatio: AIRPLANE_ICON_PIXEL_RATIO });
    }

    if (!map.getSource('completed-routes')) {
      map.addSource('completed-routes', { type: 'geojson', data: emptyFC() });
      map.addLayer({
        id: 'completed-routes-layer',
        type: 'line',
        source: 'completed-routes',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': colors.completed,
          'line-opacity': colors.completedOpacity,
          'line-width': ['interpolate', ['linear'], ['get', 'count'], 1, 2.0, 4, 3.6],
        },
      });
    }

    if (!map.getSource('active-route-preview')) {
      map.addSource('active-route-preview', { type: 'geojson', data: emptyFC() });
      map.addLayer({
        id: 'active-route-preview-layer',
        type: 'line',
        source: 'active-route-preview',
        layout: { 'line-cap': 'round' },
        paint: {
          'line-color': colors.preview,
          'line-width': 2.0,
          'line-dasharray': [2, 3],
        },
      });
    }

    if (!map.getSource('active-route-flown')) {
      map.addSource('active-route-flown', { type: 'geojson', data: emptyFC() });
      map.addLayer({
        id: 'active-route-casing',
        type: 'line',
        source: 'active-route-flown',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': colors.activeOuter,
          'line-width': 6.0,
          'line-opacity': 0.9,
        },
      });
      map.addLayer({
        id: 'active-route-core',
        type: 'line',
        source: 'active-route-flown',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': colors.activeInner,
          'line-width': 3.4,
        },
      });
    }

    if (!map.getSource('airports')) {
      map.addSource('airports', { type: 'geojson', data: emptyFC() });
      map.addLayer({
        id: 'airports-circle',
        type: 'circle',
        source: 'airports',
        paint: {
          'circle-radius': [
            'case',
            ['get', 'isActive'],
            7,
            ['interpolate', ['linear'], ['get', 'visits'], 1, 4.2, 12, 8.2],
          ],
          'circle-color': [
            'case',
            ['get', 'isActive'],
            colors.activeAirportFill,
            colors.airportFill,
          ],
          'circle-stroke-color': colors.airportStroke,
          'circle-stroke-width': 2,
        },
      });
      map.addLayer({
        id: 'airports-label',
        type: 'symbol',
        source: 'airports',
        layout: {
          'text-field': ['get', 'iata'],
          'text-size': 11,
          'text-offset': [0, -1.25],
          'text-anchor': 'bottom',
          'text-allow-overlap': false,
          'text-optional': true,
        },
        paint: {
          'text-color': colors.labelText,
          'text-halo-color': colors.labelHalo,
          'text-halo-width': 1.6,
        },
      });
    }

    if (!map.getSource('active-plane')) {
      map.addSource('active-plane', { type: 'geojson', data: emptyFC() });
      map.addLayer({
        id: 'active-plane-layer',
        type: 'symbol',
        source: 'active-plane',
        layout: {
          'icon-image': 'plane-icon',
          'icon-size': 0.72,
          'icon-rotate': ['get', 'bearing'],
          'icon-rotation-alignment': 'map',
          'icon-pitch-alignment': 'map',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
      });
    }

    setStyleReadyVersion((v) => v + 1);
  }, []);

  // Initialize MapLibre 3D Globe once
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: getMapStyleSpec(mapStyleRef.current),
      center: [46, 30],
      zoom: 1.55,
      pitch: 14,
      antialias: true,
      maxZoom: 12,
      minZoom: 0.85,
      attributionControl: false,
      canvasContextAttributes: { preserveDrawingBuffer: true },
    } as maplibregl.MapOptions);

    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');

    const popup = new maplibregl.Popup({
      closeButton: false,
      closeOnClick: false,
      offset: 12,
    });
    popupRef.current = popup;

    map.on('style.load', () => {
      attachFlightLayers(map, mapStyleRef.current);
    });

    // Disengage auto-follow when user drags/zooms manually
    map.on('dragstart', () => {
      setFollowPlane(false);
    });

    map.on('mouseenter', 'airports-circle', (e: maplibregl.MapLayerMouseEvent) => {
      map.getCanvas().style.cursor = 'pointer';
      const feat = e.features?.[0];
      if (!feat || feat.geometry.type !== 'Point') return;
      const props = feat.properties as {
        iata: string;
        city: string;
        country: string;
        visits: number;
        firstDate: string;
      };
      popup
        .setLngLat(feat.geometry.coordinates as [number, number])
        .setHTML(
          `<div style="font-size:13px;line-height:1.35">
            <div style="font-family:'IBM Plex Mono',monospace;font-weight:600;color:#C83E2B">${props.iata} — ${props.city}</div>
            <div style="opacity:0.8">${props.country} | ${props.visits} visit${props.visits > 1 ? 's' : ''}</div>
            <div style="font-family:'IBM Plex Mono',monospace;font-size:11px;opacity:0.65">First: ${formatMonthYear(props.firstDate)}</div>
          </div>`
        )
        .addTo(map);
    });

    map.on('mouseleave', 'airports-circle', () => {
      map.getCanvas().style.cursor = '';
      popup.remove();
    });

    mapRef.current = map;
    return () => {
      popup.remove();
      map.remove();
      mapRef.current = null;
    };
  }, [attachFlightLayers]);

  // Swap basemap style cleanly
  const prevStyleRef = useRef<GlobeMapStyle>(mapStyle);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || prevStyleRef.current === mapStyle) return;
    prevStyleRef.current = mapStyle;
    map.setStyle(getMapStyleSpec(mapStyle));
  }, [mapStyle]);

  // Toggle 3D Globe vs 2D Flat Mercator
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    try {
      map.setProjection({ type: globeMode ? 'globe' : 'mercator' });
      const colors = getRouteColors(mapStyle);
      map.setSky({
        'sky-color': colors.skyColor,
        'horizon-color': colors.horizonColor,
        'fog-color': colors.fogColor,
        'atmosphere-blend': globeMode ? colors.atmosphereBlend : 0,
      });
    } catch {
      // ignore if style not yet ready
    }
  }, [globeMode, mapStyle]);

  // Reset elapsedSec to full resting overview when year filter or flight count changes
  useEffect(() => {
    setElapsedSec(schedule.flightWindowSec);
    setPlaying(false);
  }, [schedule.flightWindowSec, yearFilter]);

  // Fit globe to overview showing all routes
  const fitAllRoutes = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    setFollowPlane(false);
    map.easeTo({
      center: [46, 30],
      zoom: globeModeRef.current ? 1.55 : 1.35,
      pitch: 14,
      duration: 900,
    });
  }, []);

  // Playback loop — smooth distance-scaled fly-along animation
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let raf = 0;

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      setElapsedSec((prev) => {
        const next = prev + dt * speed;
        if (next >= schedule.flightWindowSec) {
          setPlaying(false);
          return schedule.flightWindowSec;
        }
        return next;
      });
      raf = window.requestAnimationFrame(tick);
    };

    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [playing, speed, schedule.flightWindowSec]);

  const activeLegIndex =
    confirmedFlights.length === 0
      ? -1
      : isAtEnd
      ? confirmedFlights.length - 1
      : Math.max(0, pos.activeIndex);
  const activeFlight = activeLegIndex >= 0 ? confirmedFlights[activeLegIndex] : undefined;

  // Update GeoJSON sources & fly-along camera every frame (no isStyleLoaded() blocker on style switch!)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const completedSrc = map.getSource('completed-routes') as maplibregl.GeoJSONSource | undefined;
    const previewSrc = map.getSource('active-route-preview') as maplibregl.GeoJSONSource | undefined;
    const flownSrc = map.getSource('active-route-flown') as maplibregl.GeoJSONSource | undefined;
    const airportsSrc = map.getSource('airports') as maplibregl.GeoJSONSource | undefined;
    const planeSrc = map.getSource('active-plane') as maplibregl.GeoJSONSource | undefined;
    if (!completedSrc || !previewSrc || !flownSrc || !airportsSrc || !planeSrc) return;

    const routeCounts = new Map<string, number>();
    const visits = new Map<string, { airport: Airport; visits: number; firstDate: string }>();

    const touchAirport = (code: string, date: string) => {
      const ap = getAirport(code);
      if (!ap) return;
      const ex = visits.get(code);
      if (ex) ex.visits += 1;
      else visits.set(code, { airport: ap, visits: 1, firstDate: date });
    };

    const completeCount = isAtEnd
      ? confirmedFlights.length
      : Math.min(confirmedFlights.length, pos.completedCount);

    const completedFeatures: GeoJSON.Feature[] = [];
    for (let i = 0; i < completeCount; i++) {
      const f = confirmedFlights[i];
      const a = getAirport(f.origin);
      const b = getAirport(f.destination);
      if (!a || !b) continue;
      touchAirport(a.iata, f.date);
      touchAirport(b.iata, f.date);
      const key = [a.iata, b.iata].sort().join('-');
      const count = (routeCounts.get(key) ?? 0) + 1;
      routeCounts.set(key, count);
      completedFeatures.push({
        type: 'Feature',
        properties: { count },
        geometry: buildGeodesicGeometry([a.lon, a.lat], [b.lon, b.lat], 56),
      });
    }
    completedSrc.setData({ type: 'FeatureCollection', features: completedFeatures });

    const inFlight = elapsedSec > 0 && !isAtEnd && pos.activeIndex >= 0;
    if (inFlight) {
      const idx = pos.activeIndex;
      const frac = Math.max(0.005, Math.min(0.999, pos.legProgress));
      const f = confirmedFlights[idx];
      const a = getAirport(f.origin);
      const b = getAirport(f.destination);
      if (a && b) {
        touchAirport(a.iata, f.date);
        touchAirport(b.iata, f.date);
        const partial = buildPartialGeodesic([a.lon, a.lat], [b.lon, b.lat], frac, 64);
        previewSrc.setData({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: {},
              geometry: buildGeodesicGeometry([a.lon, a.lat], [b.lon, b.lat], 64),
            },
          ],
        });
        flownSrc.setData({
          type: 'FeatureCollection',
          features: [
            { type: 'Feature', properties: {}, geometry: partial.geometry },
          ],
        });
        planeSrc.setData({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: { bearing: partial.bearingDeg },
              geometry: { type: 'Point', coordinates: partial.head },
            },
          ],
        });

        if (followPlaneRef.current) {
          const target = computeLegCamera(a, b, f.distanceKm, frac, false);
          const damping = playing ? 0.14 : 0.35;
          camRef.current = {
            lon: lerpLon(camRef.current.lon, target.center[0], damping),
            lat: camRef.current.lat + (target.center[1] - camRef.current.lat) * damping,
            zoom: camRef.current.zoom + (target.zoom - camRef.current.zoom) * damping,
            pitch: camRef.current.pitch + (target.pitch - camRef.current.pitch) * damping,
          };
          map.jumpTo({
            center: [camRef.current.lon, camRef.current.lat],
            zoom: camRef.current.zoom,
            pitch: camRef.current.pitch,
          });
        }
      }
    } else if (confirmedFlights.length > 0) {
      // Resting overview — highlight latest route softly & show plane parked at final airport
      const last = confirmedFlights[confirmedFlights.length - 1];
      const a = getAirport(last.origin);
      const b = getAirport(last.destination);
      previewSrc.setData(emptyFC());
      if (a && b) {
        const full = buildPartialGeodesic([a.lon, a.lat], [b.lon, b.lat], 1, 56);
        flownSrc.setData({
          type: 'FeatureCollection',
          features: [{ type: 'Feature', properties: {}, geometry: full.geometry }],
        });
        planeSrc.setData({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: { bearing: full.bearingDeg },
              geometry: { type: 'Point', coordinates: [b.lon, b.lat] },
            },
          ],
        });
      } else {
        flownSrc.setData(emptyFC());
        planeSrc.setData(emptyFC());
      }
    } else {
      previewSrc.setData(emptyFC());
      flownSrc.setData(emptyFC());
      planeSrc.setData(emptyFC());
    }

    const airportFeatures: GeoJSON.Feature[] = [];
    for (const entry of visits.values()) {
      const isActive = Boolean(
        activeFlight &&
          (entry.airport.iata === activeFlight.origin ||
            entry.airport.iata === activeFlight.destination)
      );
      airportFeatures.push({
        type: 'Feature',
        properties: {
          iata: entry.airport.iata,
          city: entry.airport.city,
          country: entry.airport.country,
          visits: entry.visits,
          firstDate: entry.firstDate,
          isActive,
        },
        geometry: { type: 'Point', coordinates: [entry.airport.lon, entry.airport.lat] },
      });
    }
    airportsSrc.setData({ type: 'FeatureCollection', features: airportFeatures });
  }, [confirmedFlights, elapsedSec, isAtEnd, pos, activeFlight, playing, styleReadyVersion]);

  const displayStats = useMemo(() => {
    if (confirmedFlights.length === 0 || elapsedSec <= 0) {
      return { km: 0, miles: 0, dur: 0, flights: 0, trips: 0, airports: 0, countries: 0 };
    }
    if (isAtEnd) {
      return {
        km: stats.totalKm,
        miles: stats.totalMiles,
        dur: stats.totalDurationMinutes,
        flights: stats.totalFlights,
        trips: stats.totalTrips,
        airports: stats.uniqueAirports,
        countries: stats.uniqueCountries,
      };
    }
    const i = pos.activeIndex;
    const frac = pos.legProgress;
    const prev = i > 0 ? stats.timeline[i - 1] : undefined;
    const curr = stats.timeline[i];
    if (!curr) return { km: 0, miles: 0, dur: 0, flights: 0, trips: 0, airports: 0, countries: 0 };
    return {
      km: Math.round((prev?.cumulativeKm ?? 0) + (curr.cumulativeKm - (prev?.cumulativeKm ?? 0)) * frac),
      miles: Math.round(
        (prev?.cumulativeMiles ?? 0) + (curr.cumulativeMiles - (prev?.cumulativeMiles ?? 0)) * frac
      ),
      dur: Math.round(
        (prev?.cumulativeDurationMinutes ?? 0) +
          (curr.cumulativeDurationMinutes - (prev?.cumulativeDurationMinutes ?? 0)) * frac
      ),
      flights: curr.cumulativeFlights,
      trips: curr.cumulativeTrips,
      airports: curr.cumulativeAirports,
      countries: curr.cumulativeCountries,
    };
  }, [confirmedFlights.length, elapsedSec, isAtEnd, pos, stats]);

  function stepFlight(delta: number) {
    if (confirmedFlights.length === 0) return;
    setPlaying(false);
    setFollowPlane(true);
    const currentIdx = isAtEnd ? confirmedFlights.length - 1 : Math.max(0, pos.activeIndex);
    const nextIdx = Math.max(0, Math.min(confirmedFlights.length - 1, currentIdx + delta));
    const seg = schedule.segments[nextIdx];
    if (!seg) return;
    setElapsedSec(seg.startSec + seg.durationSec * 0.55);

    const f = confirmedFlights[nextIdx];
    const a = getAirport(f.origin);
    const b = getAirport(f.destination);
    const map = mapRef.current;
    if (map && a && b) {
      const target = computeLegCamera(a, b, f.distanceKm, 0.55, false);
      camRef.current = {
        lon: target.center[0],
        lat: target.center[1],
        zoom: target.zoom,
        pitch: target.pitch,
      };
      map.flyTo({
        center: target.center,
        zoom: target.zoom,
        pitch: target.pitch,
        duration: 1100,
        essential: true,
      });
    }
  }

  function handlePlayPause() {
    if (confirmedFlights.length === 0) return;
    if (!playing) {
      setFollowPlane(true);
      if (isAtEnd) {
        const first = confirmedFlights[0];
        const a = getAirport(first.origin);
        const b = getAirport(first.destination);
        if (a && b) {
          const target = computeLegCamera(a, b, first.distanceKm, 0.02, false);
          camRef.current = {
            lon: target.center[0],
            lat: target.center[1],
            zoom: target.zoom,
            pitch: target.pitch,
          };
          mapRef.current?.flyTo({
            center: target.center,
            zoom: target.zoom,
            pitch: target.pitch,
            duration: 900,
          });
        }
        setElapsedSec(0.03);
      }
      setPlaying(true);
    } else {
      setPlaying(false);
    }
  }

  const activeAirline = activeFlight?.airlineCode ? getAirline(activeFlight.airlineCode) : undefined;
  const activeOrig = activeFlight ? getAirport(activeFlight.origin) : undefined;
  const activeDest = activeFlight ? getAirport(activeFlight.destination) : undefined;

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
      {/* Header Row */}
      <div className="mb-4 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-[2.4rem] leading-[1.05] text-[var(--ink)] sm:text-[3rem]">
            3D Flight Globe
          </h1>
          <p className="mt-1 text-[15px] text-[var(--ink-secondary)]">
            {confirmedFlights.length > 0
              ? `Explore ${confirmedFlights.length} flights since ${formatMonthYear(confirmedFlights[0].date)}. Click Fly Timeline to ride along each route.`
              : 'No flights logged yet.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] p-1">
          <button
            type="button"
            onClick={() => onYearFilterChange('all')}
            className={`rounded px-3 py-1 text-[13px] font-medium ${
              yearFilter === 'all'
                ? 'bg-[var(--ink)] text-[var(--bg)]'
                : 'text-[var(--ink-secondary)] hover:text-[var(--ink)]'
            }`}
          >
            All
          </button>
          {allYears.map((yr) => (
            <button
              key={yr}
              type="button"
              onClick={() => onYearFilterChange(yr)}
              className={`rounded px-2.5 py-1 font-mono-data text-[13px] font-medium ${
                yearFilter === yr
                  ? 'bg-[var(--ink)] text-[var(--bg)]'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink)]'
              }`}
            >
              {yr}
            </button>
          ))}
        </div>
      </div>

      {/* Telemetry Summary Strip */}
      <div className="editorial-card mb-4 grid grid-cols-2 divide-x divide-y divide-[var(--border)] sm:grid-cols-4 sm:divide-y-0 lg:grid-cols-7">
        {[
          { label: 'Kilometers', value: displayStats.km.toLocaleString(), accent: true },
          { label: 'Miles', value: displayStats.miles.toLocaleString() },
          { label: 'Air Time', value: formatDuration(displayStats.dur) },
          { label: 'Flights', value: String(displayStats.flights) },
          { label: 'Trips', value: String(displayStats.trips) },
          { label: 'Airports', value: String(displayStats.airports) },
          { label: 'Countries', value: String(displayStats.countries) },
        ].map((item) => (
          <div key={item.label} className="px-4 py-3">
            <div className="text-[11px] font-medium uppercase tracking-[0.07em] text-[var(--ink-muted)]">
              {item.label}
            </div>
            <div
              className={`mt-1 font-mono-data text-[1.35rem] font-semibold leading-none ${
                item.accent ? 'text-[var(--accent)]' : 'text-[var(--ink)]'
              }`}
            >
              {item.value}
            </div>
          </div>
        ))}
      </div>

      {/* 3D MapLibre Globe Stage */}
      <div className="editorial-card relative overflow-hidden">
        <div className="relative h-[500px] w-full sm:h-[580px] lg:h-[630px]">
          <div ref={mapContainerRef} className="h-full w-full" />

          {/* Top-left Map Style Switcher (Satellite | Atlas | Vector | Night) */}
          <div className="absolute left-3 top-3 z-10 flex overflow-hidden rounded-md border border-[var(--border-strong)] bg-[var(--surface)] shadow-sm">
            {GLOBE_STYLE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMapStyle(opt.id)}
                className={`border-r border-[var(--border)] px-3 py-1.5 text-[13px] font-medium last:border-r-0 ${
                  mapStyle === opt.id
                    ? 'bg-[var(--ink)] text-[var(--bg)]'
                    : 'text-[var(--ink-secondary)] hover:bg-[var(--surface-2)] hover:text-[var(--ink)]'
                }`}
                title={opt.description}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Top-right Globe Controls */}
          <div className="absolute right-3 top-3 z-10 flex flex-col gap-1.5">
            <button
              type="button"
              onClick={() => setFollowPlane((f) => !f)}
              className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[12px] font-medium shadow-sm ${
                followPlane
                  ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
                  : 'border-[var(--border-strong)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-2)]'
              }`}
              title="Lock camera to fly along with the plane"
            >
              <NavigationArrow size={14} weight={followPlane ? 'fill' : 'regular'} />
              <span className="hidden sm:inline">Follow Plane</span>
            </button>

            <button
              type="button"
              onClick={() => setGlobeMode((g) => !g)}
              className="flex items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1.5 text-[12px] font-medium text-[var(--ink)] shadow-sm hover:bg-[var(--surface-2)]"
              title="Toggle 3D Globe / 2D Map"
            >
              {globeMode ? <Globe size={14} /> : <MapTrifold size={14} />}
              <span className="hidden sm:inline">{globeMode ? '3D Globe' : '2D Map'}</span>
            </button>

            <div className="flex flex-col overflow-hidden rounded-md border border-[var(--border-strong)] bg-[var(--surface)] shadow-sm">
              <button
                type="button"
                onClick={() => mapRef.current?.zoomIn({ duration: 250 })}
                className="border-b border-[var(--border)] p-1.5 text-[var(--ink)] hover:bg-[var(--surface-2)]"
                title="Zoom in"
              >
                <Plus size={15} />
              </button>
              <button
                type="button"
                onClick={() => mapRef.current?.zoomOut({ duration: 250 })}
                className="border-b border-[var(--border)] p-1.5 text-[var(--ink)] hover:bg-[var(--surface-2)]"
                title="Zoom out"
              >
                <Minus size={15} />
              </button>
              <button
                type="button"
                onClick={fitAllRoutes}
                className="px-2 py-1.5 text-[11px] font-medium text-[var(--ink)] hover:bg-[var(--surface-2)]"
                title="Fit entire globe"
              >
                All
              </button>
            </div>
          </div>

          {/* Active Flight Overlay Card (inside bottom-left of globe) */}
          {activeFlight && (
            <div className="pointer-events-none absolute bottom-3 left-3 z-10 max-w-[92vw] rounded-md border border-[var(--border-strong)] bg-[var(--surface)]/95 px-4 py-2.5 shadow-sm backdrop-blur-sm">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono-data text-[12px]">
                <span className="font-semibold text-[var(--accent)]">
                  #{activeLegIndex + 1}/{confirmedFlights.length} | {formatMonthYear(activeFlight.date)}
                </span>
                <span className="text-[var(--ink-muted)]">
                  {activeFlight.distanceKm.toLocaleString()} km
                </span>
              </div>
              <div className="mt-0.5 flex flex-wrap items-baseline gap-2.5">
                <span className="font-mono-data text-[1.15rem] font-semibold text-[var(--ink)]">
                  {activeFlight.origin} → {activeFlight.destination}
                </span>
                <span className="text-[13px] text-[var(--ink-secondary)]">
                  {activeOrig?.city ?? activeFlight.origin} to{' '}
                  {activeDest?.city ?? activeFlight.destination}
                </span>
              </div>
              {(activeAirline?.name || activeFlight.flightNumber) && (
                <div className="text-[12px] text-[var(--ink-muted)]">
                  {[activeAirline?.name || activeFlight.airlineName, activeFlight.flightNumber]
                    .filter(Boolean)
                    .join(' ')}
                  {activeFlight.durationMinutes ? ` | ${formatDuration(activeFlight.durationMinutes)}` : ''}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Bottom Fly-Along Playback Controls */}
        <div className="flex flex-col gap-3 border-t border-[var(--border)] bg-[var(--surface)] px-4 py-3 sm:flex-row sm:items-center">
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={handlePlayPause}
              className="btn-accent !px-3.5 !py-2"
            >
              {playing ? <Pause size={16} weight="fill" /> : <Play size={16} weight="fill" />}
              <span>{playing ? 'Pause' : 'Fly Timeline'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setElapsedSec(confirmedFlights.length > 0 ? 0.03 : 0);
                setFollowPlane(true);
                setPlaying(true);
              }}
              className="btn-secondary !px-2.5 !py-2"
              title="Replay from first flight"
              aria-label="Replay"
            >
              <ArrowCounterClockwise size={16} />
            </button>

            <button
              type="button"
              onClick={() => stepFlight(-1)}
              className="btn-secondary !px-2 !py-2"
              title="Previous flight"
              aria-label="Previous flight"
            >
              <CaretLeft size={16} />
            </button>

            <button
              type="button"
              onClick={() => stepFlight(1)}
              className="btn-secondary !px-2 !py-2"
              title="Next flight"
              aria-label="Next flight"
            >
              <CaretRight size={16} />
            </button>
          </div>

          <input
            type="range"
            min={0}
            max={Math.max(1, schedule.flightWindowSec)}
            step={0.05}
            value={Math.min(elapsedSec, Math.max(1, schedule.flightWindowSec))}
            onChange={(e) => {
              setPlaying(false);
              setElapsedSec(Number(e.target.value));
            }}
            className="atlas-slider min-w-0 flex-1"
            aria-label="Flight timeline scrubber"
          />

          <div className="flex shrink-0 items-center rounded border border-[var(--border)] p-0.5">
            {[0.5, 1, 2, 4].map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSpeed(s)}
                className={`rounded-sm px-2 py-0.5 font-mono-data text-[12px] ${
                  speed === s
                    ? 'bg-[var(--ink)] text-[var(--bg)]'
                    : 'text-[var(--ink-secondary)] hover:text-[var(--ink)]'
                }`}
              >
                {s}x
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
