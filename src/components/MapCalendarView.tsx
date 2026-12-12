import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { Building2, Calendar, Clock, MapPin, Navigation, Plane } from 'lucide-react';
import type { ActivityItem, TravelPlan } from '../types/travel.ts';
import { formatFullDate, formatShortDate, formatUsd } from '../utils/format.ts';

interface MapCalendarViewProps {
  plan: TravelPlan;
  initialDayFilter: number | 'all';
  onPromptFeedback: (prompt: string) => void;
}

const DAY_COLORS = ['#0369a1', '#0f766e', '#b45309', '#6d28d9', '#be123c'];

function getDayColor(dayNumber: number): string {
  return DAY_COLORS[(dayNumber - 1) % DAY_COLORS.length];
}

export const MapCalendarView: React.FC<MapCalendarViewProps> = ({
  plan,
  initialDayFilter,
  onPromptFeedback,
}) => {
  const [selectedDay, setSelectedDay] = useState<number | 'all'>(initialDayFilter);
  const [focusedItemId, setFocusedItemId] = useState<string | null>(null);
  const [tileWarning, setTileWarning] = useState(false);

  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const markerMapRef = useRef<Map<string, L.Marker>>(new Map());

  useEffect(() => {
    setSelectedDay(initialDayFilter);
  }, [initialDayFilter]);

  const selectedHotel = useMemo(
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

  // Initialize Leaflet map once
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const initialCenter: [number, number] = selectedHotel
      ? [selectedHotel.coords.lat, selectedHotel.coords.lng]
      : [35.0088, 135.7681];

    const map = L.map(mapContainerRef.current, {
      center: initialCenter,
      zoom: 12,
      zoomControl: true,
      scrollWheelZoom: false,
    });

    const tiles = L.tileLayer(
      'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
      {
        attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
        subdomains: 'abcd',
        maxZoom: 19,
      }
    );

    tiles.on('tileerror', () => {
      setTileWarning(true);
    });
    tiles.addTo(map);

    layerGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
      markerMapRef.current.clear();
    };
  }, []);

  // Re-plot markers & polylines whenever plan or day filter changes
  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();
    markerMapRef.current.clear();

    const boundsPoints: [number, number][] = [];

    // Plot Selected Hotel Pin
    if (selectedHotel) {
      const hotelIcon = L.divIcon({
        className: 'meridian-map-pin',
        html: `<div style="display:flex;align-items:center;justify-content:center;width:30px;height:30px;border-radius:8px;background:#0f172a;color:#ffffff;font-family:'Plus Jakarta Sans',sans-serif;font-weight:700;font-size:12px;border:2px solid #ffffff;box-shadow:0 4px 12px rgba(15,23,42,0.28);">H</div>`,
        iconSize: [30, 30],
        iconAnchor: [15, 15],
      });

      const buildPopupContent = (kicker: string, kickerColor: string, heading: string, subline: string) => {
        const container = document.createElement('div');
        container.style.minWidth = '195px';

        const kickerEl = document.createElement('div');
        kickerEl.style.fontSize = '11px';
        kickerEl.style.color = kickerColor;
        kickerEl.style.fontWeight = '600';
        kickerEl.textContent = kicker;

        const headingEl = document.createElement('div');
        headingEl.style.fontSize = '13px';
        headingEl.style.fontWeight = '700';
        headingEl.style.color = '#0f172a';
        headingEl.style.marginTop = '2px';
        headingEl.textContent = heading;

        const subEl = document.createElement('div');
        subEl.style.fontSize = '11px';
        subEl.style.color = '#475569';
        subEl.style.marginTop = '3px';
        subEl.textContent = subline;

        container.appendChild(kickerEl);
        container.appendChild(headingEl);
        container.appendChild(subEl);
        return container;
      };

      const hotelMarker = L.marker([selectedHotel.coords.lat, selectedHotel.coords.lng], {
        icon: hotelIcon,
      }).bindPopup(
        buildPopupContent(
          `${selectedHotel.partner} Hotel · Base Stay`,
          '#64748b',
          selectedHotel.name,
          selectedHotel.neighborhood
        )
      );

      hotelMarker.addTo(group);
      markerMapRef.current.set(`hotel-${selectedHotel.id}`, hotelMarker);
      boundsPoints.push([selectedHotel.coords.lat, selectedHotel.coords.lng]);
    }

    // Group activities by day to draw per-day route lines
    const byDay = new Map<number, ActivityItem[]>();
    for (const act of visibleActivities) {
      const arr = byDay.get(act.dayNumber) || [];
      arr.push(act);
      byDay.set(act.dayNumber, arr);
    }

    let globalStopIndex = 1;
    for (const [dayNum, acts] of byDay.entries()) {
      const dayColor = getDayColor(dayNum);
      const pathCoords: [number, number][] = [];

      if (selectedHotel) {
        pathCoords.push([selectedHotel.coords.lat, selectedHotel.coords.lng]);
      }

      for (const act of acts) {
        const stopNum = globalStopIndex++;
        const coord: [number, number] = [act.coords.lat, act.coords.lng];
        pathCoords.push(coord);
        boundsPoints.push(coord);

        const pinIcon = L.divIcon({
          className: 'meridian-map-pin',
          html: `<div style="display:flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:999px;background:${dayColor};color:#ffffff;font-family:'JetBrains Mono',monospace;font-weight:600;font-size:11px;border:2px solid #ffffff;box-shadow:0 3px 10px rgba(15,23,42,0.22);">${stopNum}</div>`,
          iconSize: [26, 26],
          iconAnchor: [13, 13],
        });

        const popupEl = document.createElement('div');
        popupEl.style.minWidth = '200px';
        const metaEl = document.createElement('div');
        metaEl.style.fontSize = '11px';
        metaEl.style.color = dayColor;
        metaEl.style.fontWeight = '600';
        metaEl.textContent = `Day ${act.dayNumber} · ${act.startTime}–${act.endTime}`;
        const titleEl = document.createElement('div');
        titleEl.style.fontSize = '13px';
        titleEl.style.fontWeight = '700';
        titleEl.style.color = '#0f172a';
        titleEl.style.marginTop = '2px';
        titleEl.textContent = act.title;
        const locEl = document.createElement('div');
        locEl.style.fontSize = '11px';
        locEl.style.color = '#475569';
        locEl.style.marginTop = '3px';
        locEl.textContent = `${act.location} · ${act.provider}`;
        popupEl.appendChild(metaEl);
        popupEl.appendChild(titleEl);
        popupEl.appendChild(locEl);

        const marker = L.marker(coord, { icon: pinIcon }).bindPopup(popupEl);

        marker.on('click', () => setFocusedItemId(act.id));
        marker.addTo(group);
        markerMapRef.current.set(act.id, marker);
      }

      if (pathCoords.length > 1) {
        L.polyline(pathCoords, {
          color: dayColor,
          weight: 2.5,
          opacity: 0.72,
          dashArray: '6 6',
        }).addTo(group);
      }
    }

    if (boundsPoints.length > 0) {
      const bounds = L.latLngBounds(boundsPoints);
      map.fitBounds(bounds, { padding: [44, 44], maxZoom: 14 });
    }

    // Ensure proper tile sizing after tab transitions
    const resizeTimer = setTimeout(() => {
      map.invalidateSize();
    }, 120);

    return () => clearTimeout(resizeTimer);
  }, [plan, selectedHotel, visibleActivities]);

  const handleFocusLocation = (id: string, lat: number, lng: number) => {
    setFocusedItemId(id);
    const map = mapRef.current;
    const marker = markerMapRef.current.get(id);
    if (map) {
      map.flyTo([lat, lng], 14, { duration: 0.55 });
    }
    if (marker) {
      marker.openPopup();
    }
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
            Explore daily transit corridors between your hotel, airport arrival, and scheduled experiences. Click any calendar event to center it on the map.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg overflow-x-auto self-start lg:self-auto">
          <button
            type="button"
            onClick={() => setSelectedDay('all')}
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
              onClick={() => setSelectedDay(day.dayNumber)}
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

      {/* Interactive Map Card */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Navigation className="w-4 h-4 text-sky-700" />
            <span>Itinerary Route Map</span>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-flex items-center justify-center w-4 h-4 rounded bg-slate-900 text-white text-[10px] font-bold">
                H
              </span>
              Base Stay ({selectedHotel?.partner})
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
        </div>

        <div className="relative h-[380px] w-full">
          <div ref={mapContainerRef} className="h-full w-full" />
          {tileWarning && (
            <div className="absolute bottom-3 left-3 z-[400] bg-white/95 border border-slate-200 rounded-lg px-3 py-1.5 text-xs text-slate-600 shadow-xs">
              Displaying route coordinates & markers (offline map canvas fallback)
            </div>
          )}
        </div>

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
              onClick={() =>
                handleFocusLocation(
                  `hotel-${selectedHotel.id}`,
                  selectedHotel.coords.lat,
                  selectedHotel.coords.lng
                )
              }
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
            Click any scheduled block to locate it on the route map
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
                      Open leisure day. Use the chat to add an experience or dining reservation.
                    </div>
                  ) : (
                    dayActs.map((act) => {
                      const isFocused = focusedItemId === act.id;
                      return (
                        <button
                          key={act.id}
                          type="button"
                          onClick={() =>
                            handleFocusLocation(act.id, act.coords.lat, act.coords.lng)
                          }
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
