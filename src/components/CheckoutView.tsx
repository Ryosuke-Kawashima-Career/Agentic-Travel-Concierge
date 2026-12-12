import React, { useEffect, useMemo, useState } from 'react';
import { loadStripe, type Stripe } from '@stripe/stripe-js';
import {
  Elements,
  PaymentElement,
  useElements,
  useStripe,
} from '@stripe/react-stripe-js';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Loader2,
  Lock,
  Network,
  Receipt,
  ShieldCheck,
  Webhook,
} from 'lucide-react';
import type {
  PaymentRecord,
  SwarmRun,
  TravelPlan,
  TripPricingSummary,
  WebhookEventRecord,
} from '../types/travel.ts';
import {
  formatClockTime,
  formatFullDate,
  formatShortDate,
  formatUsdFromCents,
} from '../utils/format.ts';

interface StripeConfig {
  configured: boolean;
  publishableKey: string;
  accountEmail: string;
  mode: string;
  webhookUrl: string;
  webhookPath: string;
  webhookSecretConfiguredExternally: boolean;
}

interface PaymentIntentState {
  clientSecret: string;
  paymentIntentId: string;
  chargeNowCents: number;
  totalTripCents: number;
  remainingBalanceCents: number;
  depositPercentage: 25 | 50 | 100;
  paymentMode: 'deposit' | 'full';
  balanceDueDate: string;
  receiptEmail: string;
}

interface CheckoutViewProps {
  plan: TravelPlan;
  pricing: TripPricingSummary;
  payment: PaymentRecord | null;
  webhookEvents: WebhookEventRecord[];
  onChangeDepositPercentage: (pct: 25 | 50 | 100) => void;
  onPaymentSettled: (payload: {
    plan?: TravelPlan;
    payment?: PaymentRecord;
    webhookRecord?: WebhookEventRecord;
    swarmRuns?: SwarmRun[];
  }) => void;
  onInspectSwarm: () => void;
}

interface StripePaymentFormProps {
  intentState: PaymentIntentState;
  customerEmail: string;
  onSettled: (payload: {
    plan?: TravelPlan;
    payment?: PaymentRecord;
    webhookRecord?: WebhookEventRecord;
    swarmRuns?: SwarmRun[];
  }) => void;
}

const StripePaymentForm: React.FC<StripePaymentFormProps> = ({
  intentState,
  customerEmail,
  onSettled,
}) => {
  const stripe = useStripe();
  const elements = useElements();
  const [phase, setPhase] = useState<'idle' | 'confirming' | 'webhook_settling'>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedCard, setCopiedCard] = useState(false);

  const handleCopyTestCard = async () => {
    try {
      await navigator.clipboard.writeText('4242424242424242');
      setCopiedCard(true);
      setTimeout(() => setCopiedCard(false), 1800);
    } catch {
      // Ignore clipboard failures in restricted environments
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stripe || !elements || phase !== 'idle') return;

    setErrorMsg(null);
    setPhase('confirming');

    try {
      const { error, paymentIntent } = await stripe.confirmPayment({
        elements,
        confirmParams: {
          receipt_email: customerEmail,
        },
        redirect: 'if_required',
      });

      if (error) {
        setErrorMsg(error.message || 'Payment could not be authorized. Check card details.');
        setPhase('idle');
        return;
      }

      if (!paymentIntent || paymentIntent.status !== 'succeeded') {
        setErrorMsg(
          `Payment returned status "${paymentIntent?.status || 'incomplete'}". Please try again.`
        );
        setPhase('idle');
        return;
      }

      // Payment succeeded in Stripe Sandbox — verify directly on backend & process webhook automatically
      setPhase('webhook_settling');
      const settleRes = await fetch('/api/stripe/confirm-and-dispatch-webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paymentIntentId: paymentIntent.id }),
      });

      const settleData = await settleRes.json();
      if (!settleRes.ok) {
        throw new Error(settleData.error || 'Webhook settlement failed.');
      }

      onSettled({
        plan: settleData.plan,
        payment: settleData.payment,
        webhookRecord: settleData.webhookRecord,
        swarmRuns: settleData.swarmRuns,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unexpected checkout error.');
      setPhase('idle');
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {/* Sandbox Test Card Reference */}
      <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
        <div className="space-y-0.5">
          <div className="font-medium text-slate-800">Stripe Sandbox Test Card</div>
          <div className="font-mono text-slate-600 tabular-nums">
            4242 4242 4242 4242 · Exp 12/29 · CVC 424 · ZIP 94107
          </div>
        </div>
        <button
          type="button"
          onClick={handleCopyTestCard}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-950 bg-white border border-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto cursor-pointer"
        >
          {copiedCard ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-600" />
              Copied
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5" />
              Copy card number
            </>
          )}
        </button>
      </div>

      {/* Official Stripe Payment Element */}
      <div className="p-4 rounded-xl border border-slate-200 bg-white">
        <PaymentElement
          options={{
            layout: 'tabs',
          }}
        />
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 flex items-start gap-2.5 text-xs text-red-800">
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {phase === 'webhook_settling' && (
        <div className="p-3.5 rounded-lg bg-sky-50 border border-sky-200 flex items-center gap-2.5 text-xs text-sky-900">
          <Loader2 className="w-4 h-4 text-sky-700 animate-spin shrink-0" />
          <span>
            Stripe sandbox payment succeeded. Verifying PaymentIntent and dispatching{' '}
            <span className="font-mono">payment_intent.succeeded</span> to{' '}
            <span className="font-mono">/api/stripe/webhook</span>...
          </span>
        </div>
      )}

      <button
        type="submit"
        disabled={!stripe || !elements || phase !== 'idle'}
        className="w-full py-3 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer"
      >
        {phase === 'confirming' ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin" />
            Authorizing with Stripe Sandbox...
          </>
        ) : phase === 'webhook_settling' ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin" />
            Settling Webhook & Issuing Vouchers...
          </>
        ) : (
          <>
            <Lock className="w-4 h-4" />
            {intentState.paymentMode === 'deposit'
              ? `Pay ${intentState.depositPercentage}% Deposit (${formatUsdFromCents(
                  intentState.chargeNowCents
                )})`
              : `Pay in Full (${formatUsdFromCents(intentState.chargeNowCents)})`}
          </>
        )}
      </button>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
        <span className="inline-flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-slate-600" />
          Processed via Stripe Sandbox API
        </span>
        <span className="font-mono text-[11px] tabular-nums">
          Intent {intentState.paymentIntentId}
        </span>
      </div>
    </form>
  );
};

export const CheckoutView: React.FC<CheckoutViewProps> = ({
  plan,
  pricing,
  payment,
  webhookEvents,
  onChangeDepositPercentage,
  onPaymentSettled,
  onInspectSwarm,
}) => {
  const [stripeConfig, setStripeConfig] = useState<StripeConfig | null>(null);
  const [stripePromise, setStripePromise] = useState<Promise<Stripe | null> | null>(null);
  const [customerEmail, setCustomerEmail] = useState('');
  const [intentState, setIntentState] = useState<PaymentIntentState | null>(null);
  const [loadingIntent, setLoadingIntent] = useState(false);
  const [intentError, setIntentError] = useState<string | null>(null);
  const [expandedEventId, setExpandedEventId] = useState<string | null>(null);

  const selectedFlight = useMemo(
    () => plan.flights.find((f) => f.selected) || plan.flights[0],
    [plan.flights]
  );
  const selectedHotel = useMemo(
    () => plan.hotels.find((h) => h.selected) || plan.hotels[0],
    [plan.hotels]
  );
  const selectedActivities = useMemo(
    () => plan.activities.filter((a) => a.selected),
    [plan.activities]
  );

  // Load Stripe Sandbox publishable configuration from backend
  useEffect(() => {
    let active = true;
    fetch('/api/stripe/config')
      .then((r) => r.json())
      .then((cfg: StripeConfig) => {
        if (!active) return;
        setStripeConfig(cfg);
        setCustomerEmail(cfg.accountEmail || '');
        if (cfg.configured && cfg.publishableKey) {
          setStripePromise(loadStripe(cfg.publishableKey));
        }
      })
      .catch(() => {
        if (active) setIntentError('Unable to load Stripe sandbox configuration.');
      });
    return () => {
      active = false;
    };
  }, []);

  // Create/refresh real Stripe Sandbox PaymentIntent whenever deposit tier or itinerary total changes
  useEffect(() => {
    if (!stripeConfig?.configured || plan.paymentStatus !== 'unpaid') {
      return;
    }

    let cancelled = false;
    setLoadingIntent(true);
    setIntentError(null);

    fetch('/api/stripe/create-payment-intent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tripId: plan.id,
        depositPercentage: plan.depositPercentage,
        customerEmail: customerEmail || stripeConfig.accountEmail,
      }),
    })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Could not initialize Stripe checkout.');
        return data as PaymentIntentState;
      })
      .then((data) => {
        if (!cancelled) {
          setIntentState(data);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setIntentError(err instanceof Error ? err.message : 'Unable to reach Stripe API.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingIntent(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    stripeConfig?.configured,
    stripeConfig?.accountEmail,
    plan.id,
    plan.depositPercentage,
    plan.paymentStatus,
    pricing.totalTripCents,
  ]);

  const activeDepositOption =
    pricing.depositOptions.find((o) => o.percentage === plan.depositPercentage) ||
    pricing.depositOptions[0];

  return (
    <div className="space-y-6">
      {/* Page Title */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <div className="text-xs font-medium text-slate-500">
            Stripe Sandbox Checkout & Automated Webhook Settlement
          </div>
          <h1 className="text-2xl font-semibold text-slate-900 mt-1">
            {plan.paymentStatus === 'unpaid'
              ? 'Deposit Checkout & Booking Hold'
              : 'Booking Confirmed & Settlement Receipt'}
          </h1>
          <p className="text-sm text-slate-600 mt-1 max-w-2xl">
            Reserve flights, Expedia and Agoda stays, and daily experiences with a flexible deposit. Successful payments are verified and settled automatically via the configured Stripe webhook endpoint.
          </p>
        </div>

        <button
          type="button"
          onClick={onInspectSwarm}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 hover:text-slate-950 bg-white border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto cursor-pointer"
        >
          <Network className="w-3.5 h-3.5" />
          Inspect Payment Agent
        </button>
      </div>

      {/* Main Two-Column Checkout Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left Column: Deposit Selector & Stripe Payment Form (or Confirmed Receipt) */}
        <div className="xl:col-span-7 space-y-6">
          {plan.paymentStatus !== 'unpaid' && payment ? (
            <div className="bg-white border border-emerald-200 rounded-xl overflow-hidden">
              <div className="px-6 py-5 bg-emerald-50/70 border-b border-emerald-200 flex items-start justify-between gap-4">
                <div className="flex items-start gap-3">
                  <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                  <div>
                    <h2 className="text-base font-semibold text-emerald-950">
                      {payment.paymentMode === 'deposit'
                        ? `${payment.depositPercentage}% Booking Deposit Confirmed`
                        : 'Full Trip Payment Confirmed'}
                    </h2>
                    <p className="text-xs text-emerald-800 mt-1">
                      Automatically processed via Stripe webhook{' '}
                      <span className="font-mono">/api/stripe/webhook</span> · Receipt sent to{' '}
                      <span className="font-medium">{payment.receiptEmail}</span>
                    </p>
                  </div>
                </div>
                <span className="font-mono text-xs font-semibold text-emerald-800 tabular-nums shrink-0">
                  {formatUsdFromCents(payment.amountPaidCents)} paid
                </span>
              </div>

              <div className="p-6 space-y-5">
                {/* Deposit & Remaining Balance Schedule */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pb-5 border-b border-slate-100">
                  <div>
                    <div className="text-xs text-slate-500">Paid Today</div>
                    <div className="text-lg font-semibold text-slate-900 font-mono tabular-nums mt-1">
                      {formatUsdFromCents(payment.amountPaidCents)}
                    </div>
                    <div className="text-xs text-emerald-700 mt-0.5">
                      {payment.paymentMode === 'deposit'
                        ? `${payment.depositPercentage}% Deposit captured`
                        : '100% Settled'}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Remaining Balance</div>
                    <div className="text-lg font-semibold text-slate-900 font-mono tabular-nums mt-1">
                      {formatUsdFromCents(payment.remainingBalanceCents)}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                      {payment.remainingBalanceCents > 0
                        ? `Auto-due ${formatFullDate(payment.balanceDueDate)}`
                        : 'Balance cleared'}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Stripe PaymentIntent</div>
                    <div className="text-xs font-mono font-medium text-slate-900 mt-2 break-all">
                      {payment.paymentIntentId}
                    </div>
                  </div>
                </div>

                {/* Issued Partner Confirmation Codes */}
                <div className="space-y-3">
                  <div className="text-xs font-semibold text-slate-700">
                    Issued Partner Confirmation References
                  </div>
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                    {selectedFlight && (
                      <div className="px-4 py-3 flex items-center justify-between gap-3 text-xs">
                        <div>
                          <div className="font-medium text-slate-900">
                            {selectedFlight.airline} ({selectedFlight.flightNumber})
                          </div>
                          <div className="text-slate-500">
                            {selectedFlight.partner} · {selectedFlight.departureAirport} →{' '}
                            {selectedFlight.arrivalAirport}
                          </div>
                        </div>
                        <span className="font-mono font-semibold text-emerald-700">
                          {payment.confirmationCodes.flight}
                        </span>
                      </div>
                    )}

                    {selectedHotel && (
                      <div className="px-4 py-3 flex items-center justify-between gap-3 text-xs">
                        <div>
                          <div className="font-medium text-slate-900">{selectedHotel.name}</div>
                          <div className="text-slate-500">
                            {selectedHotel.partner} ({selectedHotel.partnerPropertyId}) ·{' '}
                            {selectedHotel.nights} nights
                          </div>
                        </div>
                        <span className="font-mono font-semibold text-emerald-700">
                          {payment.confirmationCodes.hotel}
                        </span>
                      </div>
                    )}

                    <div className="px-4 py-3 flex items-center justify-between gap-3 text-xs">
                      <div>
                        <div className="font-medium text-slate-900">
                          {selectedActivities.length} Scheduled Experiences
                        </div>
                        <div className="text-slate-500">
                          Expedia Experiences, Agoda Activities & Local Concierge
                        </div>
                      </div>
                      <span className="font-mono text-slate-700">
                        {payment.confirmationCodes.activities.slice(0, 2).join(', ')}
                        {payment.confirmationCodes.activities.length > 2
                          ? ` +${payment.confirmationCodes.activities.length - 2} more`
                          : ''}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
              {/* Step 1: Deposit Plan Selector */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-slate-900">
                    01. Choose Deposit or Full Payment
                  </h2>
                  <span className="text-xs text-slate-500 tabular-nums">
                    Balance due {formatShortDate(plan.balanceDueDate)}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {pricing.depositOptions.map((opt) => {
                    const isSelected = plan.depositPercentage === opt.percentage;
                    return (
                      <button
                        key={opt.percentage}
                        type="button"
                        onClick={() => onChangeDepositPercentage(opt.percentage)}
                        className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
                          isSelected
                            ? 'border-sky-600 bg-sky-50/40 ring-1 ring-sky-600/20'
                            : 'border-slate-200 hover:border-slate-300 bg-white'
                        }`}
                      >
                        <div className="text-xs font-medium text-slate-600">{opt.label}</div>
                        <div className="text-lg font-semibold text-slate-900 font-mono tabular-nums mt-1">
                          {formatUsdFromCents(opt.chargeNowCents)}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-1">
                          {opt.remainingBalanceCents > 0
                            ? `${formatUsdFromCents(opt.remainingBalanceCents)} later`
                            : 'Nothing due later'}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Step 2: Receipt Email */}
              <div className="space-y-1.5">
                <label
                  htmlFor="stripe-receipt-email"
                  className="block text-xs font-medium text-slate-700"
                >
                  Booking Receipt & Deposit Schedule Email
                </label>
                <input
                  id="stripe-receipt-email"
                  type="email"
                  value={customerEmail}
                  onChange={(e) => setCustomerEmail(e.target.value)}
                  placeholder="traveler@example.com"
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-600/15"
                />
              </div>

              {/* Step 3: Live Stripe Sandbox Payment Element */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-900">
                    02. Payment Method (Stripe Sandbox)
                  </h2>
                  <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                    <CreditCard className="w-3.5 h-3.5" />
                    Test Mode Active
                  </span>
                </div>

                {!stripeConfig?.configured ? (
                  <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                    Stripe sandbox keys were not detected in server environment variables. Ensure{' '}
                    <span className="font-mono">STRIPE_PUBLIC_KEY</span> and{' '}
                    <span className="font-mono">STRIPE_SECRET_KEY</span> are set in{' '}
                    <span className="font-mono">.env</span>.
                  </div>
                ) : loadingIntent ? (
                  <div className="p-6 rounded-xl border border-slate-200 bg-slate-50/50 flex items-center justify-center gap-2.5 text-xs text-slate-600">
                    <Loader2 className="w-4 h-4 animate-spin text-sky-700" />
                    Creating Stripe Sandbox PaymentIntent for{' '}
                    {formatUsdFromCents(activeDepositOption.chargeNowCents)}...
                  </div>
                ) : intentError ? (
                  <div className="p-4 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                    {intentError}
                  </div>
                ) : stripePromise && intentState ? (
                  <Elements
                    key={intentState.clientSecret}
                    stripe={stripePromise}
                    options={{
                      clientSecret: intentState.clientSecret,
                      appearance: {
                        theme: 'stripe',
                        variables: {
                          colorPrimary: '#0f172a',
                          colorBackground: '#ffffff',
                          colorText: '#0f172a',
                          borderRadius: '8px',
                          fontFamily: 'DM Sans, system-ui, sans-serif',
                        },
                      },
                    }}
                  >
                    <StripePaymentForm
                      intentState={intentState}
                      customerEmail={customerEmail || stripeConfig.accountEmail}
                      onSettled={onPaymentSettled}
                    />
                  </Elements>
                ) : null}
              </div>
            </div>
          )}
        </div>

        {/* Right Column: Itemized Trip Ledger */}
        <div className="xl:col-span-5 space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Receipt className="w-4 h-4 text-slate-700" />
                <h2 className="text-sm font-semibold text-slate-900">Booking Summary</h2>
              </div>
              <span className="text-xs text-slate-500 tabular-nums">
                {plan.travelers} {plan.travelers === 1 ? 'traveler' : 'travelers'}
              </span>
            </div>

            <div className="p-5 space-y-4 text-sm">
              {selectedFlight && (
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="font-medium text-slate-900">{selectedFlight.airline}</div>
                    <div className="text-xs text-slate-500">
                      {selectedFlight.departureAirport} → {selectedFlight.arrivalAirport} ·{' '}
                      {selectedFlight.cabin} ({selectedFlight.partner})
                    </div>
                  </div>
                  <span className="font-mono font-medium text-slate-900 tabular-nums shrink-0">
                    {formatUsdFromCents(pricing.flightTotalCents)}
                  </span>
                </div>
              )}

              {selectedHotel && (
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="font-medium text-slate-900">{selectedHotel.name}</div>
                    <div className="text-xs text-slate-500">
                      {selectedHotel.partner} · {selectedHotel.nights} nights ·{' '}
                      {selectedHotel.roomType}
                    </div>
                  </div>
                  <span className="font-mono font-medium text-slate-900 tabular-nums shrink-0">
                    {formatUsdFromCents(pricing.hotelTotalCents)}
                  </span>
                </div>
              )}

              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="font-medium text-slate-900">
                    Experiences & Transfers ({selectedActivities.length})
                  </div>
                  <div className="text-xs text-slate-500">
                    Curated daily schedule across {plan.days.length} days
                  </div>
                </div>
                <span className="font-mono font-medium text-slate-900 tabular-nums shrink-0">
                  {formatUsdFromCents(pricing.activitiesTotalCents)}
                </span>
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600">
                <span>Partner taxes, airport fees & deposit hold protection (8.5%)</span>
                <span className="font-mono tabular-nums">
                  {formatUsdFromCents(pricing.taxesAndFeesCents)}
                </span>
              </div>

              <div className="pt-3 border-t border-slate-200 space-y-2">
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium text-slate-700">Total Trip Cost</span>
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                    {formatUsdFromCents(pricing.totalTripCents)}
                  </span>
                </div>

                <div className="flex items-center justify-between text-base pt-1">
                  <span className="font-semibold text-slate-900">
                    {activeDepositOption.paymentMode === 'deposit'
                      ? `Due Today (${activeDepositOption.percentage}% Deposit)`
                      : 'Due Today (100%)'}
                  </span>
                  <span className="font-mono font-bold text-sky-800 tabular-nums">
                    {formatUsdFromCents(activeDepositOption.chargeNowCents)}
                  </span>
                </div>

                {activeDepositOption.remainingBalanceCents > 0 && (
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>Remaining balance scheduled for {formatFullDate(plan.balanceDueDate)}</span>
                    <span className="font-mono tabular-nums">
                      {formatUsdFromCents(activeDepositOption.remainingBalanceCents)}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Live Stripe Webhook Endpoint & Event Feed */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Webhook className="w-4 h-4 text-sky-700 shrink-0" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Automated Stripe Webhook Endpoint
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Listens for <span className="font-mono text-slate-700">payment_intent.succeeded</span>{' '}
                events, verifies Stripe HMAC signatures, and commits booking vouchers automatically.
              </p>
            </div>
          </div>

          <div className="text-xs font-mono text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 break-all">
            POST {stripeConfig?.webhookPath || '/api/stripe/webhook'}
          </div>
        </div>

        <div className="divide-y divide-slate-100">
          {webhookEvents.length === 0 ? (
            <div className="px-5 py-8 text-center">
              <p className="text-sm text-slate-600">
                Waiting for Stripe sandbox payment completion.
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Complete a deposit checkout above with test card{' '}
                <span className="font-mono">4242 4242 4242 4242</span> to watch the verified{' '}
                <span className="font-mono">payment_intent.succeeded</span> webhook process automatically.
              </p>
            </div>
          ) : (
            webhookEvents.map((evt) => {
              const isExpanded = expandedEventId === evt.id;
              return (
                <div key={evt.id} className="px-5 py-4 space-y-2.5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span className="font-mono font-semibold text-slate-900">{evt.type}</span>
                      <span className="text-slate-400" aria-hidden="true">·</span>
                      <span className="font-mono text-slate-600">{evt.stripeEventId}</span>
                      <span className="text-slate-400" aria-hidden="true">·</span>
                      <span className="text-emerald-700 font-medium">
                        Signature Verified (HMAC-SHA256)
                      </span>
                    </div>

                    <div className="flex items-center gap-3 text-xs font-mono text-slate-500 tabular-nums shrink-0">
                      <span>{formatUsdFromCents(evt.amountCents)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatClockTime(evt.receivedAt)}</span>
                      <button
                        type="button"
                        onClick={() => setExpandedEventId(isExpanded ? null : evt.id)}
                        className="font-sans font-medium text-sky-700 hover:text-sky-900 cursor-pointer"
                      >
                        {isExpanded ? 'Hide JSON' : 'Inspect payload'}
                      </button>
                    </div>
                  </div>

                  <p className="text-xs text-slate-700 pl-6">{evt.summary}</p>

                  {isExpanded && (
                    <pre className="ml-6 p-3.5 rounded-lg bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto leading-relaxed">
                      {JSON.stringify(evt.payloadPreview, null, 2)}
                    </pre>
                  )}
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
};
