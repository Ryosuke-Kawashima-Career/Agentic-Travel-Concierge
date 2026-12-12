import React, { useState } from 'react';
import {
  ArrowRight,
  Building2,
  Calendar,
  Check,
  Compass,
  MapPin,
  MessageSquare,
  Plane,
  ShieldCheck,
} from 'lucide-react';
import type { TravelPlan, TripPricingSummary } from '../types/travel.ts';
import { formatFullDate, formatShortDate, formatUsd, formatUsdFromCents } from '../utils/format.ts';

interface ItineraryViewProps {
  plan: TravelPlan;
  pricing: TripPricingSummary;
  onSelectFlight: (flightId: string) => void;
  onSelectHotel: (hotelId: string) => void;
  onToggleActivity: (activityId: string) => void;
  onOpenCheckout: () => void;
  onOpenMapCalendar: (dayNumber?: number) => void;
  onPromptFeedback: (prompt: string) => void;
}

export const ItineraryView: React.FC<ItineraryViewProps> = ({
  plan,
  pricing,
  onSelectFlight,
  onSelectHotel,
  onToggleActivity,
  onOpenCheckout,
  onOpenMapCalendar,
  onPromptFeedback,
}) => {
  const [heroError, setHeroError] = useState(false);
  const [hotelFilter, setHotelFilter] = useState<'all' | 'Expedia' | 'Agoda'>('all');
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});

  const depositOption =
    pricing.depositOptions.find((o) => o.percentage === plan.depositPercentage) ||
    pricing.depositOptions[0];

  const filteredHotels = plan.hotels.filter((h) =>
    hotelFilter === 'all' ? true : h.partner === hotelFilter
  );

  const selectedActivitiesCount = plan.activities.filter((a) => a.selected).length;

  return (
    <div className="space-y-8">
      {/* Editorial Destination Hero */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="relative h-56 sm:h-64 w-full bg-slate-900 overflow-hidden">
          {plan.heroImageUrl && !heroError ? (
            <img
              src={plan.heroImageUrl}
              alt={`${plan.destination}, ${plan.country} editorial landscape`}
              referrerPolicy="no-referrer"
              onError={() => setHeroError(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full bg-gradient-to-br from-slate-900 via-slate-800 to-sky-950 flex items-center justify-end px-10">
              <Compass className="w-28 h-28 text-white/10" strokeWidth={1.25} />
            </div>
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-slate-950/35 to-transparent" />

          <div className="absolute inset-x-0 bottom-0 p-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="max-w-2xl">
              <div className="text-xs font-medium text-slate-200/90 flex flex-wrap items-center gap-2">
                <span>{plan.destination}, {plan.country}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">
                  {formatShortDate(plan.startDate)} – {formatShortDate(plan.endDate)}
                </span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">
                  {plan.travelers} {plan.travelers === 1 ? 'traveler' : 'travelers'}
                </span>
                <span aria-hidden="true">·</span>
                <span>From {plan.origin}</span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-semibold text-white mt-1.5 tracking-tight">
                {plan.title}
              </h1>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => onOpenMapCalendar()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-white/15 hover:bg-white/25 backdrop-blur-sm border border-white/25 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <MapPin className="w-3.5 h-3.5" />
                Map & Calendar
              </button>
              <button
                type="button"
                onClick={onOpenCheckout}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-950 bg-white hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {plan.paymentStatus === 'unpaid'
                  ? `Reserve with ${formatUsdFromCents(depositOption.chargeNowCents)} Deposit`
                  : 'View Booking & Receipt'}
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Full-Width 4-Column Trip Cost & Deposit Summary Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-slate-200 bg-white">
          <div className="p-4 sm:p-5">
            <div className="text-xs text-slate-500">Total Trip Cost</div>
            <div className="text-lg font-semibold text-slate-900 font-mono tabular-nums mt-1">
              {formatUsdFromCents(pricing.totalTripCents)}
            </div>
            <div className="text-xs text-slate-500 mt-0.5">Includes taxes & partner fees</div>
          </div>

          <div className="p-4 sm:p-5">
            <div className="text-xs text-slate-500">
              {depositOption.paymentMode === 'deposit'
                ? `${depositOption.percentage}% Deposit Today`
                : 'Full Payment Today'}
            </div>
            <div className="text-lg font-semibold text-sky-800 font-mono tabular-nums mt-1">
              {formatUsdFromCents(depositOption.chargeNowCents)}
            </div>
            <div className="text-xs text-slate-500 mt-0.5">Stripe Sandbox instant hold</div>
          </div>

          <div className="p-4 sm:p-5">
            <div className="text-xs text-slate-500">Remaining Balance</div>
            <div className="text-lg font-semibold text-slate-900 font-mono tabular-nums mt-1">
              {formatUsdFromCents(depositOption.remainingBalanceCents)}
            </div>
            <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {depositOption.remainingBalanceCents > 0
                ? `Due ${formatShortDate(plan.balanceDueDate)}`
                : 'No remaining balance'}
            </div>
          </div>

          <div className="p-4 sm:p-5">
            <div className="text-xs text-slate-500">Booking Status</div>
            <div className="text-base font-semibold mt-1.5 flex items-center gap-1.5">
              {plan.paymentStatus === 'paid_in_full' ? (
                <span className="text-emerald-700">Confirmed · Paid in Full</span>
              ) : plan.paymentStatus === 'deposit_paid' ? (
                <span className="text-emerald-700">Deposit Paid · Held</span>
              ) : (
                <span className="text-amber-700">Proposal Ready</span>
              )}
            </div>
            <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
              1 flight · 1 stay · {selectedActivitiesCount} activities
            </div>
          </div>
        </div>
      </section>

      {/* Flights Section */}
      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">01. Flights</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Select your preferred round-trip fare. Changing options updates the deposit calculation automatically.
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              onPromptFeedback(
                `Show me an alternative flight option to ${plan.destination} with different departure times or cabin class`
              )
            }
            className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-700 hover:text-sky-900 cursor-pointer self-start sm:self-auto"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            Ask Flight Agent for alternatives
          </button>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {plan.flights.map((flight) => (
            <div
              key={flight.id}
              className={`bg-white rounded-xl border p-5 transition-colors ${
                flight.selected
                  ? 'border-sky-600 ring-1 ring-sky-600/20'
                  : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <Plane className="w-3.5 h-3.5 text-slate-600" />
                    <span className="font-medium text-slate-700">{flight.partner}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{flight.flightNumber}</span>
                    <span aria-hidden="true">·</span>
                    <span>{flight.cabin}</span>
                  </div>
                  <h3 className="text-base font-semibold text-slate-900 mt-1.5">
                    {flight.airline}
                  </h3>
                </div>

                <div className="text-right shrink-0">
                  <div className="text-lg font-semibold text-slate-900 font-mono tabular-nums">
                    {formatUsd(flight.totalPrice)}
                  </div>
                  <div className="text-xs text-slate-500 font-mono tabular-nums">
                    {formatUsd(flight.pricePerTraveler)} / traveler
                  </div>
                </div>
              </div>

              <div className="mt-4 pt-4 border-t border-slate-100 grid grid-cols-2 gap-4 text-xs">
                <div>
                  <div className="text-slate-400">Outbound · {formatShortDate(flight.departureDate)}</div>
                  <div className="font-mono font-medium text-slate-900 mt-1 tabular-nums">
                    {flight.departureAirport} {flight.departureTime} → {flight.arrivalAirport}{' '}
                    {flight.arrivalTime}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">Return · {formatShortDate(flight.returnDate)}</div>
                  <div className="font-mono font-medium text-slate-900 mt-1 tabular-nums">
                    {flight.arrivalAirport} {flight.returnDepartureTime} → {flight.departureAirport}{' '}
                    {flight.returnArrivalTime}
                  </div>
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-slate-500 flex flex-wrap items-center gap-2">
                  <span>{flight.stops === 0 ? 'Nonstop' : `${flight.stops} stop`}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{flight.duration}</span>
                  <span aria-hidden="true">·</span>
                  <span>{flight.baggageIncluded}</span>
                  {flight.bookingRef && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono font-semibold text-emerald-700">
                        Ref {flight.bookingRef}
                      </span>
                    </>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => onSelectFlight(flight.id)}
                  disabled={plan.paymentStatus !== 'unpaid'}
                  className={`px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed ${
                    flight.selected
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {flight.selected ? 'Selected for Booking' : 'Select Flight'}
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Hotels Section (Expedia & Agoda Properties) */}
      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              02. Hotels & Boutique Stays (Expedia & Agoda)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Compare verified Expedia and Agoda partner properties with transparent cancellation policies and deposit holds.
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg self-start sm:self-auto">
            {(['all', 'Expedia', 'Agoda'] as const).map((partner) => (
              <button
                key={partner}
                type="button"
                onClick={() => setHotelFilter(partner)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  hotelFilter === partner
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {partner === 'all' ? 'All Partners' : partner}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {filteredHotels.map((hotel) => {
            const imgBroken = brokenImages[hotel.id];
            return (
              <div
                key={hotel.id}
                className={`bg-white rounded-xl border overflow-hidden flex flex-col transition-colors ${
                  hotel.selected
                    ? 'border-sky-600 ring-1 ring-sky-600/20'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="h-40 w-full bg-slate-100 relative overflow-hidden">
                  {hotel.imageUrl && !imgBroken ? (
                    <img
                      src={hotel.imageUrl}
                      alt={`${hotel.name} suite interior`}
                      referrerPolicy="no-referrer"
                      onError={() =>
                        setBrokenImages((prev) => ({ ...prev, [hotel.id]: true }))
                      }
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full bg-gradient-to-br from-slate-100 to-slate-200/80 flex flex-col items-center justify-center p-4 text-center">
                      <Building2 className="w-7 h-7 text-slate-400" strokeWidth={1.5} />
                      <span className="text-xs font-medium text-slate-500 mt-2">
                        {hotel.partner} Partner Property
                      </span>
                    </div>
                  )}
                </div>

                <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                  <div>
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                      <span className="font-semibold text-slate-800">{hotel.partner}</span>
                      <span className="font-mono text-slate-500">{hotel.partnerPropertyId}</span>
                    </div>

                    <h3 className="text-base font-semibold text-slate-900 mt-1.5">
                      {hotel.name}
                    </h3>

                    <div className="mt-1 text-xs text-slate-500 flex flex-wrap items-center gap-1.5">
                      <span>{hotel.neighborhood}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono font-medium text-slate-700 tabular-nums">
                        {hotel.rating.toFixed(1)}/10
                      </span>
                      <span className="tabular-nums">({hotel.reviewCount.toLocaleString()} reviews)</span>
                    </div>

                    <div className="mt-3 text-xs text-slate-700 font-medium">{hotel.roomType}</div>

                    <div className="mt-2 text-xs text-slate-500 space-y-1">
                      <div className="tabular-nums">
                        {formatShortDate(hotel.checkIn)} – {formatShortDate(hotel.checkOut)} ({hotel.nights} nights)
                      </div>
                      <div className="flex items-center gap-1.5 text-emerald-700">
                        <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {hotel.freeCancellation
                            ? `Free cancellation until ${formatShortDate(hotel.cancellationDeadline)}`
                            : 'Standard partner cancellation'}
                        </span>
                      </div>
                      <div>
                        {hotel.breakfastIncluded ? 'Daily breakfast included' : 'Room only'} ·{' '}
                        {hotel.amenities.slice(0, 2).join(', ')}
                      </div>
                    </div>

                    {hotel.bookingRef && (
                      <div className="mt-2.5 text-xs font-mono font-semibold text-emerald-700">
                        Confirmed Voucher {hotel.bookingRef}
                      </div>
                    )}
                  </div>

                  <div className="pt-4 border-t border-slate-100 flex items-end justify-between gap-3">
                    <div>
                      <div className="text-lg font-semibold text-slate-900 font-mono tabular-nums">
                        {formatUsd(hotel.totalPrice)}
                      </div>
                      <div className="text-xs text-slate-500 font-mono tabular-nums">
                        {formatUsd(hotel.pricePerNight)} / night
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onSelectHotel(hotel.id)}
                      disabled={plan.paymentStatus !== 'unpaid'}
                      className={`px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed ${
                        hotel.selected
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {hotel.selected ? 'Selected Stay' : 'Choose Stay'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Day-by-Day Activities & Experiences */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              03. Daily Experiences & Guided Activities
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Toggle activities to include in your booking or ask the chat planner to swap any day’s pace.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onOpenMapCalendar(1)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-700 hover:text-sky-900 cursor-pointer self-start sm:self-auto"
          >
            <Calendar className="w-3.5 h-3.5" />
            Open hourly calendar & map routes
          </button>
        </div>

        <div className="space-y-4">
          {plan.days.map((day) => {
            const dayActivities = plan.activities.filter((a) => a.dayNumber === day.dayNumber);
            return (
              <div
                key={day.dayNumber}
                className="bg-white border border-slate-200 rounded-xl overflow-hidden"
              >
                <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-50/50">
                  <div>
                    <div className="text-xs font-medium text-slate-500 tabular-nums">
                      Day {day.dayNumber} · {formatFullDate(day.date)}
                    </div>
                    <h3 className="text-base font-semibold text-slate-900 mt-0.5">
                      {day.title}
                    </h3>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <button
                      type="button"
                      onClick={() => onOpenMapCalendar(day.dayNumber)}
                      className="text-xs font-medium text-slate-600 hover:text-slate-950 whitespace-nowrap cursor-pointer"
                    >
                      View Day {day.dayNumber} on Map
                    </button>
                    <span className="text-slate-300" aria-hidden="true">|</span>
                    <button
                      type="button"
                      onClick={() =>
                        onPromptFeedback(
                          `Refine Day ${day.dayNumber} (${day.title}): suggest a more relaxed afternoon option`
                        )
                      }
                      className="text-xs font-medium text-sky-700 hover:text-sky-900 whitespace-nowrap cursor-pointer"
                    >
                      Refine Day {day.dayNumber}
                    </button>
                  </div>
                </div>

                <div className="px-5 py-3 border-b border-slate-100 text-xs text-slate-600 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <span>{day.summary}</span>
                  <span className="text-slate-500 shrink-0">Transit: {day.transitNotes}</span>
                </div>

                <div className="divide-y divide-slate-100">
                  {dayActivities.map((act) => (
                    <div
                      key={act.id}
                      className={`px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4 transition-colors ${
                        act.selected ? 'bg-white' : 'bg-slate-50/60 opacity-70'
                      }`}
                    >
                      <div className="flex items-start gap-3.5 min-w-0">
                        <button
                          type="button"
                          disabled={plan.paymentStatus !== 'unpaid'}
                          onClick={() => onToggleActivity(act.id)}
                          aria-label={act.selected ? `Remove ${act.title}` : `Include ${act.title}`}
                          className={`mt-0.5 h-5 w-5 rounded border flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:cursor-not-allowed ${
                            act.selected
                              ? 'bg-slate-900 border-slate-900 text-white'
                              : 'bg-white border-slate-300 text-transparent hover:border-slate-500'
                          }`}
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>

                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                            <span className="font-mono font-medium text-slate-700 tabular-nums">
                              {act.startTime} – {act.endTime}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{act.category}</span>
                            <span aria-hidden="true">·</span>
                            <span>{act.provider}</span>
                            <span aria-hidden="true">·</span>
                            <span>{act.neighborhood}</span>
                            {act.bookingRef && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono font-semibold text-emerald-700">
                                  Pass {act.bookingRef}
                                </span>
                              </>
                            )}
                          </div>
                          <div className="text-sm font-semibold text-slate-900 mt-1">
                            {act.title}
                          </div>
                          <p className="text-xs text-slate-600 mt-0.5 leading-relaxed max-w-2xl">
                            {act.description}
                          </p>
                        </div>
                      </div>

                      <div className="flex md:flex-col items-center md:items-end justify-between gap-1 shrink-0 pl-8 md:pl-0">
                        <div className="text-sm font-semibold text-slate-900 font-mono tabular-nums">
                          {formatUsd(act.totalPrice)}
                        </div>
                        <div className="text-xs text-slate-500 font-mono tabular-nums">
                          {formatUsd(act.pricePerTraveler)} / guest
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
