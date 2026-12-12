import { useCallback, useEffect, useState } from 'react';
import { ChatPanel } from './components/ChatPanel.tsx';
import { CheckoutView } from './components/CheckoutView.tsx';
import { ItineraryView } from './components/ItineraryView.tsx';
import { MapCalendarView } from './components/MapCalendarView.tsx';
import { SwarmView } from './components/SwarmView.tsx';
import {
  createInitialMessages,
  createInitialSwarmRun,
  createInitialTravelPlan,
} from './data/defaultPlan.ts';
import type {
  ChatMessage,
  PaymentRecord,
  SwarmRun,
  TravelPlan,
  TripPricingSummary,
  WebhookEventRecord,
} from './types/travel.ts';
import { formatUsdFromCents } from './utils/format.ts';

type WorkspaceTab = 'itinerary' | 'swarm' | 'map' | 'checkout';

function computeLocalPricingFallback(plan: TravelPlan): TripPricingSummary {
  const flight = plan.flights.find((f) => f.selected) || plan.flights[0];
  const hotel = plan.hotels.find((h) => h.selected) || plan.hotels[0];
  const acts = plan.activities.filter((a) => a.selected);

  const flightTotalCents = flight ? Math.round(flight.totalPrice * 100) : 0;
  const hotelTotalCents = hotel ? Math.round(hotel.totalPrice * 100) : 0;
  const activitiesTotalCents = acts.reduce((sum, a) => sum + Math.round(a.totalPrice * 100), 0);
  const subtotal = flightTotalCents + hotelTotalCents + activitiesTotalCents;
  const taxesAndFeesCents = Math.round(subtotal * 0.085);
  const totalTripCents = subtotal + taxesAndFeesCents;

  return {
    flightTotalCents,
    hotelTotalCents,
    activitiesTotalCents,
    taxesAndFeesCents,
    totalTripCents,
    depositOptions: ([25, 50, 100] as const).map((pct) => {
      const chargeNowCents =
        pct === 100 ? totalTripCents : Math.round((totalTripCents * pct) / 100);
      return {
        percentage: pct,
        label: pct === 100 ? 'Pay in Full (100%)' : `${pct}% Booking Deposit`,
        chargeNowCents,
        remainingBalanceCents: Math.max(0, totalTripCents - chargeNowCents),
        paymentMode: pct === 100 ? 'full' : 'deposit',
      };
    }),
  };
}

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('itinerary');
  const [mapDayFilter, setMapDayFilter] = useState<number | 'all'>('all');

  const [plan, setPlan] = useState<TravelPlan>(() => createInitialTravelPlan());
  const [pricing, setPricing] = useState<TripPricingSummary>(() =>
    computeLocalPricingFallback(createInitialTravelPlan())
  );
  const [messages, setMessages] = useState<ChatMessage[]>(() => createInitialMessages());
  const [chatInput, setChatInput] = useState('');
  const [isPlanning, setIsPlanning] = useState(false);

  const [swarmRuns, setSwarmRuns] = useState<SwarmRun[]>(() => [createInitialSwarmRun()]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>('run-initial-kyoto');
  const [liveRun, setLiveRun] = useState<SwarmRun | null>(null);

  const [payment, setPayment] = useState<PaymentRecord | null>(null);
  const [webhookEvents, setWebhookEvents] = useState<WebhookEventRecord[]>([]);

  // Hydrate authoritative server state on mount
  useEffect(() => {
    fetch('/api/plan')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) return;
        if (data.plan) setPlan(data.plan);
        if (data.pricing) setPricing(data.pricing);
        if (Array.isArray(data.swarmRuns) && data.swarmRuns.length > 0) {
          setSwarmRuns(data.swarmRuns);
          setSelectedRunId(data.swarmRuns[0].id);
        }
        if (data.payment) setPayment(data.payment);
        if (Array.isArray(data.webhookEvents)) setWebhookEvents(data.webhookEvents);
      })
      .catch(() => {
        // Initial fallback state is already loaded
      });
  }, []);

  // Subscribe to real-time Stripe Webhook SSE stream so external webhooks update UI instantly
  useEffect(() => {
    const es = new EventSource('/api/webhooks/stream');
    es.addEventListener('webhook_processed', (evt) => {
      try {
        const parsed = JSON.parse((evt as MessageEvent).data);
        if (parsed.event) {
          setWebhookEvents((prev) => {
            if (prev.some((e) => e.id === parsed.event.id)) return prev;
            return [parsed.event, ...prev];
          });
        }
        if (parsed.plan) setPlan(parsed.plan);
        if (parsed.payment) setPayment(parsed.payment);
      } catch {
        // Ignore malformed event
      }
    });
    return () => es.close();
  }, []);

  const syncSelectionWithServer = useCallback(
    async (patch: {
      selectedFlightId?: string;
      selectedHotelId?: string;
      selectedActivityIds?: string[];
      depositPercentage?: 25 | 50 | 100;
    }) => {
      try {
        const res = await fetch('/api/trips/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tripId: plan.id, ...patch }),
        });
        if (!res.ok) return;
        const data = await res.json();
        if (data.plan) setPlan(data.plan);
        if (data.pricing) setPricing(data.pricing);
      } catch {
        // Optimistic update already applied
      }
    },
    [plan.id]
  );

  const handleSelectFlight = (flightId: string) => {
    if (plan.paymentStatus !== 'unpaid') return;
    setPlan((prev) => {
      const next: TravelPlan = {
        ...prev,
        flights: prev.flights.map((f) => ({ ...f, selected: f.id === flightId })),
      };
      setPricing(computeLocalPricingFallback(next));
      return next;
    });
    syncSelectionWithServer({ selectedFlightId: flightId });
  };

  const handleSelectHotel = (hotelId: string) => {
    if (plan.paymentStatus !== 'unpaid') return;
    setPlan((prev) => {
      const next: TravelPlan = {
        ...prev,
        hotels: prev.hotels.map((h) => ({ ...h, selected: h.id === hotelId })),
      };
      setPricing(computeLocalPricingFallback(next));
      return next;
    });
    syncSelectionWithServer({ selectedHotelId: hotelId });
  };

  const handleToggleActivity = (activityId: string) => {
    if (plan.paymentStatus !== 'unpaid') return;
    setPlan((prev) => {
      const nextActivities = prev.activities.map((a) =>
        a.id === activityId ? { ...a, selected: !a.selected } : a
      );
      const next: TravelPlan = { ...prev, activities: nextActivities };
      setPricing(computeLocalPricingFallback(next));
      syncSelectionWithServer({
        selectedActivityIds: nextActivities.filter((a) => a.selected).map((a) => a.id),
      });
      return next;
    });
  };

  const handleChangeDepositPercentage = (pct: 25 | 50 | 100) => {
    setPlan((prev) => ({ ...prev, depositPercentage: pct }));
    syncSelectionWithServer({ depositPercentage: pct });
  };

  const handleSendMessage = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || isPlanning) return;

    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: trimmed,
      timestamp: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, userMsg]);
    setChatInput('');
    setIsPlanning(true);

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: trimmed,
          tripId: plan.id,
          conversationHistory: messages.slice(-6).map((m) => ({
            role: m.role,
            content: m.content,
          })),
        }),
      });

      if (!response.ok || !response.body) {
        const errJson = await response.json().catch(() => ({}));
        throw new Error(errJson.error || 'Travel agent swarm could not process your request.');
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const rawBlocks = buffer.split('\n\n');
        buffer = rawBlocks.pop() || '';

        for (const block of rawBlocks) {
          const lines = block.split('\n');
          let eventName = 'message';
          let dataLine = '';
          for (const line of lines) {
            if (line.startsWith('event:')) {
              eventName = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              dataLine += line.slice(5).trim();
            }
          }
          if (!dataLine) continue;

          const parsed = JSON.parse(dataLine);

          if (eventName === 'swarm_update') {
            const run = parsed as SwarmRun;
            setLiveRun(run);
            setSwarmRuns((prev) => {
              const exists = prev.some((r) => r.id === run.id);
              return exists ? prev.map((r) => (r.id === run.id ? run : r)) : [run, ...prev];
            });
            setSelectedRunId(run.id);
          } else if (eventName === 'result') {
            if (parsed.plan) setPlan(parsed.plan);
            if (parsed.pricing) setPricing(parsed.pricing);
            if (parsed.swarmRun) {
              setLiveRun(null);
              setSwarmRuns((prev) => {
                const exists = prev.some((r) => r.id === parsed.swarmRun.id);
                return exists
                  ? prev.map((r) => (r.id === parsed.swarmRun.id ? parsed.swarmRun : r))
                  : [parsed.swarmRun, ...prev];
              });
              setSelectedRunId(parsed.swarmRun.id);
            }
            if (parsed.assistantMessage) {
              setMessages((prev) => [...prev, parsed.assistantMessage]);
            }
            // Reset any prior payment record if user requested a revised itinerary
            if (parsed.plan?.paymentStatus === 'unpaid') {
              setPayment(null);
            }
          } else if (eventName === 'error') {
            throw new Error(parsed.error || 'Agent swarm encountered an error.');
          }
        }
      }
    } catch (err) {
      const errorText =
        err instanceof Error ? err.message : 'Unable to reach the travel planning agents.';
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          content: `I could not complete that update: ${errorText}`,
          timestamp: new Date().toISOString(),
        },
      ]);
    } finally {
      setIsPlanning(false);
      setLiveRun(null);
    }
  };

  const handlePaymentSettled = (payload: {
    plan?: TravelPlan;
    payment?: PaymentRecord;
    webhookRecord?: WebhookEventRecord;
    swarmRuns?: SwarmRun[];
  }) => {
    if (payload.plan) setPlan(payload.plan);
    if (payload.payment) setPayment(payload.payment);
    if (payload.webhookRecord) {
      setWebhookEvents((prev) => {
        if (prev.some((e) => e.id === payload.webhookRecord!.id)) return prev;
        return [payload.webhookRecord!, ...prev];
      });
    }
    if (payload.swarmRuns && payload.swarmRuns.length > 0) {
      setSwarmRuns(payload.swarmRuns);
      setSelectedRunId(payload.swarmRuns[0].id);
    }

    if (payload.payment) {
      const paidStr = formatUsdFromCents(payload.payment.amountPaidCents);
      setMessages((prev) => [
        ...prev,
        {
          id: `msg-paid-${Date.now()}`,
          role: 'assistant',
          content:
            payload.payment!.paymentMode === 'deposit'
              ? `Your ${payload.payment!.depositPercentage}% deposit (${paidStr}) has been verified via Stripe webhook. Flight ${payload.payment!.confirmationCodes.flight} and hotel voucher ${payload.payment!.confirmationCodes.hotel} are now confirmed.`
              : `Your full payment (${paidStr}) has been verified via Stripe webhook. All flight, hotel, and experience vouchers are confirmed.`,
          timestamp: new Date().toISOString(),
          swarmRunId: payload.swarmRuns?.[0]?.id,
        },
      ]);
    }
  };

  const activeDepositOption =
    pricing.depositOptions.find((o) => o.percentage === plan.depositPercentage) ||
    pricing.depositOptions[0];

  const navItems: { id: WorkspaceTab; label: string }[] = [
    { id: 'itinerary', label: 'Itinerary' },
    { id: 'swarm', label: 'Agent Swarm' },
    { id: 'map', label: 'Map & Calendar' },
    { id: 'checkout', label: 'Checkout' },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 h-15 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-8">
        <a
          href="#itinerary"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab('itinerary');
          }}
          className="text-lg font-bold tracking-tight text-slate-950 whitespace-nowrap shrink-0"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          Meridian
        </a>

        <nav className="flex items-center gap-6 overflow-x-auto" aria-label="Workspace views">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`py-4 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'border-slate-950 text-slate-950'
                    : 'border-transparent text-slate-500 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('checkout')}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 hover:bg-slate-800 text-white transition-colors whitespace-nowrap shrink-0 tabular-nums cursor-pointer"
          >
            {plan.paymentStatus === 'unpaid'
              ? `Pay Deposit · ${formatUsdFromCents(activeDepositOption.chargeNowCents)}`
              : 'Booking Confirmed'}
          </button>
        </div>
      </header>

      {/* Main Persistent Split Workspace */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-[380px_minmax(0,1fr)] min-h-0">
        {/* Left Rail: Conversational Travel Planner & Natural-Language Feedback */}
        <div className="lg:h-[calc(100vh-3.75rem)] lg:sticky lg:top-15 border-b lg:border-b-0 border-slate-200">
          <ChatPanel
            messages={messages}
            inputValue={chatInput}
            onInputChange={setChatInput}
            onSendMessage={handleSendMessage}
            isPlanning={isPlanning}
            activeRun={liveRun || swarmRuns[0] || null}
            onInspectSwarm={(runId) => {
              if (runId) setSelectedRunId(runId);
              setActiveTab('swarm');
            }}
          />
        </div>

        {/* Right Fluid Viewport */}
        <main className="min-w-0 px-5 sm:px-8 py-6 sm:py-8 max-w-[1160px] w-full mx-auto">
          {activeTab === 'itinerary' && (
            <ItineraryView
              plan={plan}
              pricing={pricing}
              onSelectFlight={handleSelectFlight}
              onSelectHotel={handleSelectHotel}
              onToggleActivity={handleToggleActivity}
              onOpenCheckout={() => setActiveTab('checkout')}
              onOpenMapCalendar={(dayNum) => {
                setMapDayFilter(dayNum ?? 'all');
                setActiveTab('map');
              }}
              onPromptFeedback={(prompt) => handleSendMessage(prompt)}
            />
          )}

          {activeTab === 'swarm' && (
            <SwarmView
              runs={swarmRuns}
              selectedRunId={selectedRunId}
              onSelectRun={(id) => setSelectedRunId(id)}
              onPromptFeedback={(prompt) => handleSendMessage(prompt)}
            />
          )}

          {activeTab === 'map' && (
            <MapCalendarView
              plan={plan}
              initialDayFilter={mapDayFilter}
              onPromptFeedback={(prompt) => handleSendMessage(prompt)}
            />
          )}

          {activeTab === 'checkout' && (
            <CheckoutView
              plan={plan}
              pricing={pricing}
              payment={payment}
              webhookEvents={webhookEvents}
              onChangeDepositPercentage={handleChangeDepositPercentage}
              onPaymentSettled={handlePaymentSettled}
              onInspectSwarm={() => setActiveTab('swarm')}
            />
          )}
        </main>
      </div>
    </div>
  );
}
