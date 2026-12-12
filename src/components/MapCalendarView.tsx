import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  AlertCircle,
  Building2,
  Calendar,
  Car,
  Clock,
  Footprints,
  MapPin,
  Navigation,
  Plane,
  Plus,
  Search,
  TrainFront,
  X,
} from 'lucide-react';
import type { ActivityItem, HotelOption, TravelPlan } from '../types/travel.ts';
import { formatFullDate, formatShortDate, formatUsd } from '../utils/format.ts';

interface MapCalendarViewProps {
  plan: TravelPlan;
  initialDayFilter: number | 'all';
  onPromptFeedback: (prompt: string) => void;
}

type MapTravelMode = 'WALKING' | 'DRIVING' | 'TRANSIT';

interface SelectedPinInfo {
  id: string;
  position: google.maps.LatLngLiteral;
  kicker: string;
  kickerColor: string;
  title: string;
  subtitle: string;
  address?: string;
  isSearchedPlace?: boolean;
}

interface RouteStats {
  distanceText: string;
  durationText: string;
  mode: MapTravelMode;
  source: 'routes_api' | 'direct_corridor';
}

const DAY_COLORS = ['#0369a1', '#0f766e', '#b45309', '#6d28d9', '#be123c'];
const GOOGLE_MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
const MAP_ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];
const MAPS_LIBRARIES: ('marker' | 'routes' | 'places')[] = ['marker', 'routes', 'places'];

function getDayColor(dayNumber: number): string {
  return DAY_COLORS[(dayNumber - 1) % DAY_COLORS.length];
}

function formatDistanceMeters(meters: number): string {
  if (!Number.isFinite(meters) || meters <= 0) return '';
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(1)} km`;
  }
  return `${Math.round(meters)} m`;
}

function formatDurationMillis(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const totalMins = Math.max(1, Math.round(ms / 60000));
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins} min`;
}

// Fits map viewport smoothly to active itinerary stops or pans to a focused stop
const ViewportController: React.FC<{
  boundsKey: string;
  points: google.maps.LatLngLiteral[];
  focusTarget: { key: string; lat: number; lng: number } | null;
}> = ({ boundsKey, points, focusTarget }) => {
  const map = useMap();
  const coreLib = useMapsLibrary('core');
  const lastBoundsKeyRef = useRef<string>('');
  const lastFocusKeyRef = useRef<string>('');

  useEffect(() => {
    if (!map || !coreLib || points.length === 0) return;
    if (lastBoundsKeyRef.current === boundsKey) return;
    lastBoundsKeyRef.current = boundsKey;

    if (points.length === 1) {
      map.panTo(points[0]);
      map.setZoom(14);
      return;
    }

    const bounds = new coreLib.LatLngBounds();
    for (const pt of points) {
      bounds.extend(pt);
    }
    map.fitBounds(bounds, { top: 56, right: 56, bottom: 56, left: 56 });
  }, [map, coreLib, boundsKey, points]);

  useEffect(() => {
    if (!map || !focusTarget) return;
    if (lastFocusKeyRef.current === focusTarget.key) return;
    lastFocusKeyRef.current = focusTarget.key;

    map.panTo({ lat: focusTarget.lat, lng: focusTarget.lng });
    const currentZoom = map.getZoom() ?? 12;
    if (currentZoom < 14) {
      map.setZoom(14);
    }
  }, [map, focusTarget]);

  return null;
};

// Modern Routes API renderer using Route.computeRoutes (never legacy DirectionsService)
// Uses primitive dependencies, useRef for imperative polylines, and latched in-flight request protection.
const ItineraryRoutesOverlay: React.FC<{
  selectedDay: number | 'all';
  travelMode: MapTravelMode;
  hotelLat: number | null;
  hotelLng: number | null;
  dayStopSeriesKey: string;
  daySegments: { dayNumber: number; color: string; path: google.maps.LatLngLiteral[] }[];
  onStatsChange: (stats: RouteStats | null) => void;
  onRouteError: (msg: string | null) => void;
}> = ({
  selectedDay,
  travelMode,
  hotelLat,
  hotelLng,
  dayStopSeriesKey,
  daySegments,
  onStatsChange,
  onRouteError,
}) => {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const mapsLib = useMapsLibrary('maps');

  const polylinesRef = useRef<google.maps.Polyline[]>([]);
  const lastFetchedKeyRef = useRef<string | null>(null);
  const inFlightRef = useRef<{
    key: string;
    promise: ReturnType<typeof google.maps.routes.Route.computeRoutes>;
  } | null>(null);

  const onStatsChangeRef = useRef(onStatsChange);
  const onRouteErrorRef = useRef(onRouteError);
  const daySegmentsRef = useRef(daySegments);
  onStatsChangeRef.current = onStatsChange;
  onRouteErrorRef.current = onRouteError;
  daySegmentsRef.current = daySegments;

  const isSingleDay = selectedDay !== 'all';
  const requestKey = `${selectedDay}|${travelMode}|${hotelLat ?? 'none'},${hotelLng ?? 'none'}|${dayStopSeriesKey}`;

  useEffect(() => {
    if (!map || !mapsLib) return;

    const clearOverlays = () => {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };

    const drawDirectCorridors = (segments: typeof daySegments) => {
      clearOverlays();
      const created: google.maps.Polyline[] = [];
      for (const seg of segments) {
        if (seg.path.length < 2) continue;
        const line = new mapsLib.Polyline({
          path: seg.path,
          geodesic: true,
          strokeColor: seg.color,
          strokeOpacity: 0.78,
          strokeWeight: 3,
          map,
        });
        created.push(line);
      }
      polylinesRef.current = created;
    };

    // Multi-day overview draws clean color-coded corridor polylines per day
    if (!isSingleDay) {
      lastFetchedKeyRef.current = requestKey;
      onStatsChangeRef.current(null);
      onRouteErrorRef.current(null);
      drawDirectCorridors(daySegmentsRef.current);
      return;
    }

    const activeSegment = daySegmentsRef.current[0];
    if (!activeSegment || activeSegment.path.length < 2) {
      clearOverlays();
      onStatsChangeRef.current(null);
      onRouteErrorRef.current(null);
      return;
    }

    // If Routes library isn't ready yet, render direct corridor until available
    if (!routesLib) {
      drawDirectCorridors([activeSegment]);
      return;
    }

    if (lastFetchedKeyRef.current === requestKey) {
      polylinesRef.current.forEach((p) => {
        if (p.getMap() !== map) p.setMap(map);
      });
      return;
    }

    let cancelled = false;
    const pathPts = activeSegment.path;
    const origin = pathPts[0];
    const destination = pathPts[pathPts.length - 1];
    // Note: TRANSIT in Routes API does not support intermediate waypoints;
    // for WALKING / DRIVING include all intermediate daily stops.
    const intermediates =
      travelMode === 'TRANSIT'
        ? []
        : pathPts.slice(1, -1).map((pt) => ({ location: pt }));

    let activePromise: ReturnType<typeof google.maps.routes.Route.computeRoutes>;
    if (inFlightRef.current?.key === requestKey) {
      activePromise = inFlightRef.current.promise;
    } else {
      clearOverlays();
      lastFetchedKeyRef.current = null;
      onRouteErrorRef.current(null);

      // Uses Google Maps JavaScript SDK Routes library (Route.computeRoutes)
      // https://developers.google.com/maps/documentation/javascript/routes?utm_campaign=gmp_mcp_codeassist_v1_aistudio
      const request: google.maps.routes.ComputeRoutesRequest = {
        origin,
        destination,
        ...(intermediates.length > 0 ? { intermediates } : {}),
        travelMode: travelMode as google.maps.TravelModeString,
        fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
      };

      activePromise = routesLib.Route.computeRoutes(request);
      inFlightRef.current = { key: requestKey, promise: activePromise };
    }

    activePromise
      .then((result) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) {
          inFlightRef.current = null;
        }
        lastFetchedKeyRef.current = requestKey;

        const route = result?.routes?.[0];
        if (!route) {
          drawDirectCorridors([activeSegment]);
          onStatsChangeRef.current({
            distanceText: '',
            durationText: '',
            mode: travelMode,
            source: 'direct_corridor',
          });
          return;
        }

        const newPolylines = route.createPolylines();
        newPolylines.forEach((polyline: google.maps.Polyline) => {
          polyline.setOptions({
            strokeColor: activeSegment.color,
            strokeOpacity: 0.9,
            strokeWeight: 4,
          });
          polyline.setMap(map);
        });
        polylinesRef.current = newPolylines;

        const distMeters = typeof route.distanceMeters === 'number' ? route.distanceMeters : 0;
        const durMs = typeof route.durationMillis === 'number' ? route.durationMillis : 0;
        onStatsChangeRef.current({
          distanceText: formatDistanceMeters(distMeters),
          durationText: formatDurationMillis(durMs),
          mode: travelMode,
          source: 'routes_api',
        });
      })
      .catch(() => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) {
          inFlightRef.current = null;
        }
        // Latch request key to prevent infinite retry loops
        lastFetchedKeyRef.current = requestKey;
        drawDirectCorridors([activeSegment]);
        onStatsChangeRef.current(null);
        onRouteErrorRef.current(
          'Unable to compute live route directions for this mode. Showing direct corridor path.'
        );
      });

    return () => {
      cancelled = true;
    };
  }, [map, mapsLib, routesLib, isSingleDay, requestKey, travelMode]);

  useEffect(() => {
    return () => {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };
  }, []);

  return null;
};

// Imperatively mounted Places API (New) PlaceAutocompleteElement (per CF8)
const PlaceExplorerControl: React.FC<{
  destinationHint: string;
  onSelectPlace: (place: {
    id: string;
    name: string;
    address: string;
    position: google.maps.LatLngLiteral;
  }) => void;
}> = ({ destinationHint, onSelectPlace }) => {
  const map = useMap();
  const placesLib = useMapsLibrary('places');
  const containerRef = useRef<HTMLDivElement>(null);
  const onSelectPlaceRef = useRef(onSelectPlace);
  onSelectPlaceRef.current = onSelectPlace;

  useEffect(() => {
    if (!map || !placesLib || !containerRef.current) return;

    // Imperative instantiation of modern PlaceAutocompleteElement (Places API New)
    // https://developers.google.com/maps/documentation/javascript/place-autocomplete-new?utm_campaign=gmp_mcp_codeassist_v1_aistudio
    const autocomplete = new placesLib.PlaceAutocompleteElement();
    containerRef.current.innerHTML = '';
    containerRef.current.appendChild(autocomplete);

    const syncBounds = () => {
      const bounds = map.getBounds();
      if (bounds) {
        autocomplete.locationBias = bounds.toJSON();
      }
    };

    syncBounds();
    const boundsListener = map.addListener('idle', syncBounds);

    const handlePlaceSelect = (rawEvent: Event) => {
      const event = rawEvent as google.maps.places.PlacePredictionSelectEvent;
      if (!event.placePrediction) return;
      const place = event.placePrediction.toPlace();
      void place
        .fetchFields({
          fields: ['id', 'displayName', 'formattedAddress', 'location', 'viewport'],
        })
        .then(() => {
          if (place.viewport) {
            map.fitBounds(place.viewport);
          } else if (place.location) {
            map.panTo(place.location);
            map.setZoom(15);
          }
          if (place.location) {
            onSelectPlaceRef.current({
              id: place.id || `place-${Date.now()}`,
              name: place.displayName || 'Selected Place',
              address: place.formattedAddress || destinationHint,
              position: {
                lat: place.location.lat(),
                lng: place.location.lng(),
              },
            });
          }
        })
        .catch(() => {
          // Non-fatal: user can try another selection
        });
    };

    autocomplete.addEventListener('gmp-select', handlePlaceSelect);

    return () => {
      google.maps.event.removeListener(boundsListener);
      autocomplete.removeEventListener('gmp-select', handlePlaceSelect);
      if (containerRef.current) {
        containerRef.current.innerHTML = '';
      }
    };
  }, [map, placesLib, destinationHint]);

  return (
    <div className="px-5 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div className="flex items-center gap-2 text-xs text-slate-600 shrink-0">
        <Search className="w-3.5 h-3.5 text-slate-500" />
        <span className="font-medium text-slate-800">Explore {destinationHint}</span>
        <span className="hidden md:inline text-slate-500">
          · Search verified places on Google Maps to add to your trip
        </span>
      </div>
      <div ref={containerRef} className="w-full sm:w-80 min-h-[40px]" />
    </div>
  );
};

export const MapCalendarView: React.FC<MapCalendarViewProps> = ({
  plan,
  initialDayFilter,
  onPromptFeedback,
}) => {
  const [selectedDay, setSelectedDay] = useState<number | 'all'>(initialDayFilter);
  const [travelMode, setTravelMode] = useState<MapTravelMode>('WALKING');
  const [focusedItemId, setFocusedItemId] = useState<string | null>(null);
  const [focusTarget, setFocusTarget] = useState<{
    key: string;
    lat: number;
    lng: number;
  } | null>(null);
  const [activePin, setActivePin] = useState<SelectedPinInfo | null>(null);
  const [searchedPlace, setSearchedPlace] = useState<{
    id: string;
    name: string;
    address: string;
    position: google.maps.LatLngLiteral;
  } | null>(null);
  const [routeStats, setRouteStats] = useState<RouteStats | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);

  useEffect(() => {
    setSelectedDay(initialDayFilter);
    setActivePin(null);
  }, [initialDayFilter]);

  const selectedHotel: HotelOption | undefined = useMemo(
    () => plan.hotels.find((h) => h.selected) || plan.hotels[0],
    [plan.hotels]
  );

  const selectedFlight = useMemo(
    () => plan.flights.find((f) => f.selected) || plan.flights[0],
    [plan.flights]
  );

  const visibleActivities = useMemo(() => {
    return plan.activities
      .filter((a) => a.selected && (selectedDay === 'all' || a.dayNumber === selectedDay))
      .sort((a, b) =>
        a.dayNumber !== b.dayNumber
          ? a.dayNumber - b.dayNumber
          : a.startTime.localeCompare(b.startTime)
      );
  }, [plan.activities, selectedDay]);

  const defaultCenter: google.maps.LatLngLiteral = useMemo(() => {
    if (selectedHotel) {
      return { lat: selectedHotel.coords.lat, lng: selectedHotel.coords.lng };
    }
    if (visibleActivities[0]) {
      return { lat: visibleActivities[0].coords.lat, lng: visibleActivities[0].coords.lng };
    }
    return { lat: 35.0088, lng: 135.7681 };
  }, [selectedHotel, visibleActivities]);

  // Build day route segments using plain Record (never new Map() in files importing GoogleMap)
  const { daySegments, dayStopSeriesKey, allBoundsPoints, boundsKey } = useMemo(() => {
    const grouped: Record<number, ActivityItem[]> = {};
    for (const act of visibleActivities) {
      if (!grouped[act.dayNumber]) grouped[act.dayNumber] = [];
      grouped[act.dayNumber].push(act);
    }

    const dayNumbers = Object.keys(grouped)
      .map(Number)
      .sort((a, b) => a - b);

    const segments: { dayNumber: number; color: string; path: google.maps.LatLngLiteral[] }[] = [];
    const pts: google.maps.LatLngLiteral[] = [];

    if (selectedHotel) {
      pts.push({ lat: selectedHotel.coords.lat, lng: selectedHotel.coords.lng });
    }

    for (const dayNum of dayNumbers) {
      const path: google.maps.LatLngLiteral[] = [];
      if (selectedHotel) {
        path.push({ lat: selectedHotel.coords.lat, lng: selectedHotel.coords.lng });
      }
      for (const act of grouped[dayNum]) {
        const pt = { lat: act.coords.lat, lng: act.coords.lng };
        path.push(pt);
        pts.push(pt);
      }
      segments.push({
        dayNumber: dayNum,
        color: getDayColor(dayNum),
        path,
      });
    }

    const seriesKey = segments
      .map((s) => `${s.dayNumber}:${s.path.map((p) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`).join(';')}`)
      .join('|');

    const bKey = `${plan.id}|${selectedDay}|${seriesKey}`;

    return {
      daySegments: segments,
      dayStopSeriesKey: seriesKey,
      allBoundsPoints: pts,
      boundsKey: bKey,
    };
  }, [plan.id, selectedDay, selectedHotel, visibleActivities]);

  const handleFocusActivity = (act: ActivityItem) => {
    const pos = { lat: act.coords.lat, lng: act.coords.lng };
    setFocusedItemId(act.id);
    setFocusTarget({ key: `${act.id}-${Date.now()}`, lat: pos.lat, lng: pos.lng });
    setActivePin({
      id: act.id,
      position: pos,
      kicker: `Day ${act.dayNumber} · ${act.startTime}–${act.endTime}`,
      kickerColor: getDayColor(act.dayNumber),
      title: act.title,
      subtitle: `${act.location} · ${act.provider}`,
    });
  };

  const handleFocusHotel = () => {
    if (!selectedHotel) return;
    const pos = { lat: selectedHotel.coords.lat, lng: selectedHotel.coords.lng };
    setFocusedItemId(`hotel-${selectedHotel.id}`);
    setFocusTarget({ key: `hotel-${selectedHotel.id}-${Date.now()}`, lat: pos.lat, lng: pos.lng });
    setActivePin({
      id: `hotel-${selectedHotel.id}`,
      position: pos,
      kicker: `${selectedHotel.partner} Hotel · Base Stay`,
      kickerColor: '#475569',
      title: selectedHotel.name,
      subtitle: selectedHotel.neighborhood,
      address: selectedHotel.address,
    });
  };

  const visibleDays = plan.days.filter((d) =>
    selectedDay === 'all' ? true : d.dayNumber === selectedDay
  );

  return (
    <div className="space-y-6">
      {/* Header & Day Filter Bar */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <div className="text-xs font-medium text-slate-500">
            Route Geography & Schedule · {plan.destination}, {plan.country}
          </div>
          <h1 className="text-2xl font-semibold text-slate-900 mt-1">
            Interactive Map & Travel Calendar
          </h1>
          <p className="text-sm text-slate-600 mt-1 max-w-2xl">
            Explore your hotel base, daily route paths, and verified places on Google Maps. Select a single day to compute walking, transit, or driving travel times.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg overflow-x-auto self-start lg:self-auto">
          <button
            type="button"
            onClick={() => {
              setSelectedDay('all');
              setActivePin(null);
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              selectedDay === 'all'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            All Days
          </button>
          {plan.days.map((day) => (
            <button
              key={day.dayNumber}
              type="button"
              onClick={() => {
                setSelectedDay(day.dayNumber);
                setActivePin(null);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                selectedDay === day.dayNumber
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Day {day.dayNumber}
            </button>
          ))}
        </div>
      </div>

      {/* Interactive Google Maps Card */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Navigation className="w-4 h-4 text-sky-700" />
            <span>Itinerary Route Map</span>
            {routeStats && routeStats.source === 'routes_api' && routeStats.durationText && (
              <span className="text-xs font-normal text-slate-500 font-mono tabular-nums ml-1">
                · {routeStats.durationText} ({routeStats.distanceText})
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {selectedDay !== 'all' ? (
              <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg">
                {(
                  [
                    { id: 'WALKING', label: 'Walk', icon: Footprints },
                    { id: 'TRANSIT', label: 'Transit', icon: TrainFront },
                    { id: 'DRIVING', label: 'Drive', icon: Car },
                  ] as const
                ).map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setTravelMode(id)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      travelMode === id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {label}
                  </button>
                ))}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-flex items-center justify-center w-4 h-4 rounded bg-slate-900 text-white text-[10px] font-bold">
                    H
                  </span>
                  Base Stay
                </span>
                {plan.days.map((d) => (
                  <span key={d.dayNumber} className="inline-flex items-center gap-1.5">
                    <span
                      className="w-2.5 h-2.5 rounded-full"
                      style={{ backgroundColor: getDayColor(d.dayNumber) }}
                    />
                    Day {d.dayNumber}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        {!GOOGLE_MAPS_API_KEY ? (
          <div className="p-8 bg-slate-50 text-center space-y-2">
            <AlertCircle className="w-6 h-6 text-amber-600 mx-auto" />
            <div className="text-sm font-semibold text-slate-900">
              Google Maps API key is not configured
            </div>
            <p className="text-xs text-slate-600 max-w-md mx-auto">
              Add <span className="font-mono">VITE_GOOGLE_MAPS_API_KEY</span> to your environment configuration and restart the server to load the interactive Google Map.
            </p>
          </div>
        ) : (
          <APIProvider
            apiKey={GOOGLE_MAPS_API_KEY}
            libraries={MAPS_LIBRARIES}
            language="en"
          >
            <PlaceExplorerControl
              destinationHint={plan.destination}
              onSelectPlace={(place) => {
                setSearchedPlace(place);
                setActivePin({
                  id: place.id,
                  position: place.position,
                  kicker: 'Verified Place on Google Maps',
                  kickerColor: '#0369a1',
                  title: place.name,
                  subtitle: place.address,
                  isSearchedPlace: true,
                });
              }}
            />

            {/* Explicit sized container required for Google Map rendering (CF2) */}
            <div className="relative h-[420px] w-full">
              <GoogleMap
                className="w-full h-full"
                defaultCenter={defaultCenter}
                defaultZoom={12}
                mapId="DEMO_MAP_ID"
                gestureHandling="greedy"
                mapTypeControl={false}
                streetViewControl={true}
                fullscreenControl={true}
                internalUsageAttributionIds={MAP_ATTRIBUTION_IDS}
                onClick={() => setActivePin(null)}
              >
                <ViewportController
                  boundsKey={boundsKey}
                  points={allBoundsPoints}
                  focusTarget={focusTarget}
                />

                <ItineraryRoutesOverlay
                  selectedDay={selectedDay}
                  travelMode={travelMode}
                  hotelLat={selectedHotel ? selectedHotel.coords.lat : null}
                  hotelLng={selectedHotel ? selectedHotel.coords.lng : null}
                  dayStopSeriesKey={dayStopSeriesKey}
                  daySegments={daySegments}
                  onStatsChange={setRouteStats}
                  onRouteError={setRouteError}
                />

                {/* Base Stay Hotel AdvancedMarker */}
                {selectedHotel && (
                  <AdvancedMarker
                    position={{
                      lat: selectedHotel.coords.lat,
                      lng: selectedHotel.coords.lng,
                    }}
                    title={selectedHotel.name}
                    zIndex={20}
                    onClick={handleFocusHotel}
                  >
                    <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-slate-900 text-white font-bold text-xs border-2 border-white shadow-md cursor-pointer">
                      H
                    </div>
                  </AdvancedMarker>
                )}

                {/* Numbered Daily Activity AdvancedMarkers */}
                {visibleActivities.map((act, index) => {
                  const color = getDayColor(act.dayNumber);
                  const isFocused = focusedItemId === act.id;
                  return (
                    <AdvancedMarker
                      key={act.id}
                      position={{ lat: act.coords.lat, lng: act.coords.lng }}
                      title={act.title}
                      zIndex={isFocused ? 30 : 10 + index}
                      onClick={() => handleFocusActivity(act)}
                    >
                      <div
                        className={`flex items-center justify-center w-7 h-7 rounded-full text-white font-mono font-semibold text-xs border-2 border-white shadow-md transition-transform cursor-pointer ${
                          isFocused ? 'scale-125' : 'hover:scale-110'
                        }`}
                        style={{ backgroundColor: color }}
                      >
                        {index + 1}
                      </div>
                    </AdvancedMarker>
                  );
                })}

                {/* User-Searched Verified Google Place AdvancedMarker */}
                {searchedPlace && (
                  <AdvancedMarker
                    position={searchedPlace.position}
                    title={searchedPlace.name}
                    zIndex={35}
                    onClick={() =>
                      setActivePin({
                        id: searchedPlace.id,
                        position: searchedPlace.position,
                        kicker: 'Verified Place on Google Maps',
                        kickerColor: '#0369a1',
                        title: searchedPlace.name,
                        subtitle: searchedPlace.address,
                        isSearchedPlace: true,
                      })
                    }
                  >
                    <div className="flex items-center justify-center w-8 h-8 rounded-full bg-sky-700 text-white border-2 border-white shadow-lg cursor-pointer">
                      <MapPin className="w-4 h-4" />
                    </div>
                  </AdvancedMarker>
                )}

                {/* InfoWindow for Selected Pin */}
                {activePin && (
                  <InfoWindow
                    position={activePin.position}
                    maxWidth={260}
                    onCloseClick={() => setActivePin(null)}
                  >
                    <div className="p-0.5 space-y-1.5 text-slate-900">
                      <div
                        className="text-[11px] font-semibold"
                        style={{ color: activePin.kickerColor }}
                      >
                        {activePin.kicker}
                      </div>
                      <div className="text-sm font-semibold leading-snug">
                        {activePin.title}
                      </div>
                      <div className="text-xs text-slate-600">{activePin.subtitle}</div>
                      {activePin.address && (
                        <div className="text-[11px] text-slate-500">{activePin.address}</div>
                      )}
                      {activePin.isSearchedPlace && (
                        <div className="pt-1.5 flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              onPromptFeedback(
                                `Add "${activePin.title}" (${activePin.subtitle}) into my ${plan.destination} itinerary on Day ${
                                  selectedDay === 'all' ? 2 : selectedDay
                                }`
                              );
                              setActivePin(null);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                            Add to itinerary
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSearchedPlace(null);
                              setActivePin(null);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                            Clear
                          </button>
                        </div>
                      )}
                    </div>
                  </InfoWindow>
                )}
              </GoogleMap>

              {routeError && (
                <div className="absolute bottom-3 left-3 z-10 bg-white/95 border border-slate-200 rounded-lg px-3 py-1.5 text-xs text-slate-700 shadow-xs">
                  {routeError}
                </div>
              )}
            </div>
          </APIProvider>
        )}

        {/* Flight & Hotel Coordinate Anchor Bar */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/70 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
          {selectedFlight && (
            <div className="flex items-center gap-2 text-slate-700">
              <Plane className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <span className="font-medium">
                Flight Corridor: {selectedFlight.departureAirport} → {selectedFlight.arrivalAirport}
              </span>
              <span className="text-slate-400" aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-slate-500">
                {selectedFlight.airline} {selectedFlight.flightNumber}
              </span>
            </div>
          )}

          {selectedHotel && (
            <button
              type="button"
              onClick={handleFocusHotel}
              className="inline-flex items-center gap-1.5 text-sky-700 hover:text-sky-900 font-medium cursor-pointer self-start md:self-auto"
            >
              <Building2 className="w-3.5 h-3.5" />
              Center on {selectedHotel.name}
            </button>
          )}
        </div>
      </div>

      {/* Interactive Travel Calendar Grid */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-slate-700" />
            <h2 className="text-sm font-semibold text-slate-900">
              Day-by-Day Travel Calendar ({formatShortDate(plan.startDate)} –{' '}
              {formatShortDate(plan.endDate)})
            </h2>
          </div>
          <span className="text-xs text-slate-500">
            Click any scheduled block to center it on Google Maps
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-200">
          {visibleDays.map((day) => {
            const dayActs = plan.activities
              .filter((a) => a.selected && a.dayNumber === day.dayNumber)
              .sort((a, b) => a.startTime.localeCompare(b.startTime));
            const accent = getDayColor(day.dayNumber);

            return (
              <div key={day.dayNumber} className="p-5 space-y-4 border-b border-slate-200">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 text-xs font-medium text-slate-500 tabular-nums">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: accent }}
                      />
                      <span>Day {day.dayNumber}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatFullDate(day.date)}</span>
                    </div>
                    <h3 className="text-base font-semibold text-slate-900 mt-1">{day.title}</h3>
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    {selectedDay === 'all' && (
                      <button
                        type="button"
                        onClick={() => setSelectedDay(day.dayNumber)}
                        className="text-xs font-medium text-slate-600 hover:text-slate-950 whitespace-nowrap cursor-pointer"
                      >
                        Route Day {day.dayNumber}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        onPromptFeedback(
                          `Adjust the timing on Day ${day.dayNumber} (${formatShortDate(day.date)}) so mornings start after 09:30`
                        )
                      }
                      className="text-xs font-medium text-sky-700 hover:text-sky-900 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Adjust times
                    </button>
                  </div>
                </div>

                {/* Flight arrival / check-in anchor on Day 1 */}
                {day.dayNumber === 1 && selectedFlight && (
                  <div className="px-3.5 py-2.5 rounded-lg bg-slate-50 border border-slate-200/80 text-xs">
                    <div className="flex items-center justify-between gap-2 font-mono text-slate-600 tabular-nums">
                      <span>Arrival · {selectedFlight.arrivalTime}</span>
                      <span>{selectedFlight.arrivalAirport}</span>
                    </div>
                    <div className="font-medium text-slate-900 mt-0.5">
                      {selectedFlight.airline} {selectedFlight.flightNumber} lands at{' '}
                      {selectedFlight.arrivalCity}
                    </div>
                    {selectedHotel && (
                      <div className="text-slate-500 mt-0.5">
                        Hotel check-in at {selectedHotel.name} ({selectedHotel.partner}) from 15:00
                      </div>
                    )}
                  </div>
                )}

                {/* Scheduled Activity Blocks */}
                <div className="space-y-2.5">
                  {dayActs.length === 0 ? (
                    <div className="text-xs text-slate-500 py-3">
                      Open leisure day. Use the chat or map search to add an experience.
                    </div>
                  ) : (
                    dayActs.map((act) => {
                      const isFocused = focusedItemId === act.id;
                      return (
                        <button
                          key={act.id}
                          type="button"
                          onClick={() => handleFocusActivity(act)}
                          className={`w-full text-left p-3.5 rounded-lg border transition-colors cursor-pointer ${
                            isFocused
                              ? 'border-sky-600 bg-sky-50/40'
                              : 'border-slate-200 hover:border-slate-300 bg-white'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="inline-flex items-center gap-1.5 font-mono font-medium text-slate-700 tabular-nums">
                              <Clock className="w-3 h-3 text-slate-400" />
                              {act.startTime} – {act.endTime}
                            </span>
                            <span className="font-mono text-slate-600 tabular-nums">
                              {formatUsd(act.totalPrice)}
                            </span>
                          </div>
                          <div className="text-sm font-semibold text-slate-900 mt-1">
                            {act.title}
                          </div>
                          <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-500">
                            <MapPin className="w-3 h-3 shrink-0" />
                            <span className="truncate">
                              {act.location} · {act.provider}
                            </span>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>

                {/* Transit Note Footer */}
                <div className="pt-2 border-t border-slate-100 text-xs text-slate-500">
                  <span className="font-medium text-slate-700">Transit guidance: </span>
                  {day.transitNotes}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
