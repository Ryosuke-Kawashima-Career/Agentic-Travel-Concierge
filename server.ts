import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import Stripe from 'stripe';
import { createServer as createViteServer } from 'vite';
import {
  createInitialSwarmRun,
  createInitialTravelPlan,
  DINING_KYOTO_IMG,
  HERO_KYOTO_IMG,
  HOTEL_SUITE_IMG,
} from './src/data/defaultPlan.ts';
import type {
  PaymentRecord,
  SwarmAgentId,
  SwarmRun,
  SwarmStep,
  TravelPlan,
  TripPricingSummary,
  WebhookEventRecord,
} from './src/types/travel.ts';

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

// Server-side Stripe initialization strictly from .env / process.env
const stripeSecretKey = process.env.STRIPE_SECRET_KEY?.trim() || '';
const stripePublicKey = process.env.STRIPE_PUBLIC_KEY?.trim() || '';
const stripeAccountEmail = (
  process.env.STRIPE_EMAIL ||
  process.env.STRIPE_EMIAL ||
  'traveler@example.com'
).trim();

// Webhook signing secret: use configured STRIPE_WEBHOOK_SECRET if present,
// otherwise generate an ephemeral per-boot HMAC secret for verified demo webhook dispatch.
const configuredWebhookSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim() || '';
const activeWebhookSecret =
  configuredWebhookSecret || `whsec_${crypto.randomBytes(24).toString('hex')}`;

const stripe = stripeSecretKey
  ? new Stripe(stripeSecretKey, {
      apiVersion: '2025-02-24.acacia' as Stripe.LatestApiVersion,
    })
  : null;

// Server-side Gemini client with required aistudio-build User-Agent header
function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please check Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// Authoritative server-side state stores (keyed by tripId)
const tripStore = new Map<string, TravelPlan>();
const swarmRunStore = new Map<string, SwarmRun[]>();
const paymentStore = new Map<string, PaymentRecord>();
const webhookEvents: WebhookEventRecord[] = [];
const processedStripeEventIds = new Set<string>();
const webhookSubscribers = new Set<express.Response>();

// Seed initial trip
const initialPlan = createInitialTravelPlan();
tripStore.set(initialPlan.id, initialPlan);
swarmRunStore.set(initialPlan.id, [createInitialSwarmRun()]);

function calculateTripPricing(plan: TravelPlan): TripPricingSummary {
  const selectedFlight = plan.flights.find((f) => f.selected) || plan.flights[0];
  const selectedHotel = plan.hotels.find((h) => h.selected) || plan.hotels[0];
  const selectedActivities = plan.activities.filter((a) => a.selected);

  const flightTotalCents = selectedFlight
    ? Math.round(selectedFlight.totalPrice * 100)
    : 0;
  const hotelTotalCents = selectedHotel
    ? Math.round(selectedHotel.totalPrice * 100)
    : 0;
  const activitiesTotalCents = selectedActivities.reduce(
    (sum, item) => sum + Math.round(item.totalPrice * 100),
    0
  );

  const subtotalCents = flightTotalCents + hotelTotalCents + activitiesTotalCents;
  const taxesAndFeesCents = Math.round(subtotalCents * 0.085);
  const totalTripCents = subtotalCents + taxesAndFeesCents;

  const percentages: (25 | 50 | 100)[] = [25, 50, 100];
  const depositOptions = percentages.map((pct) => {
    const chargeNowCents =
      pct === 100 ? totalTripCents : Math.round((totalTripCents * pct) / 100);
    return {
      percentage: pct,
      label: pct === 100 ? 'Pay in Full (100%)' : `${pct}% Booking Deposit`,
      chargeNowCents,
      remainingBalanceCents: Math.max(0, totalTripCents - chargeNowCents),
      paymentMode: (pct === 100 ? 'full' : 'deposit') as 'deposit' | 'full',
    };
  });

  return {
    flightTotalCents,
    hotelTotalCents,
    activitiesTotalCents,
    taxesAndFeesCents,
    totalTripCents,
    depositOptions,
  };
}

function generateBookingRef(prefix: string): string {
  const token = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}-${token}`;
}

function broadcastWebhookEvent(record: WebhookEventRecord, updatedPlan?: TravelPlan, paymentRecord?: PaymentRecord) {
  const payload = JSON.stringify({
    event: record,
    plan: updatedPlan,
    payment: paymentRecord,
  });
  for (const res of webhookSubscribers) {
    try {
      res.write(`event: webhook_processed\ndata: ${payload}\n\n`);
    } catch {
      webhookSubscribers.delete(res);
    }
  }
}

function processVerifiedStripeEvent(
  event: Stripe.Event,
  verificationMethod: 'stripe_signature' | 'sandbox_verified_dispatch'
): {
  webhookRecord: WebhookEventRecord;
  updatedPlan?: TravelPlan;
  paymentRecord?: PaymentRecord;
  swarmRun?: SwarmRun;
} {
  // Idempotency guard for repeated webhook deliveries
  if (processedStripeEventIds.has(event.id)) {
    const existing = webhookEvents.find((e) => e.stripeEventId === event.id);
    const existingPlan = existing ? tripStore.get(existing.tripId) : undefined;
    const existingPayment = existing ? paymentStore.get(existing.tripId) : undefined;
    if (existing) {
      return {
        webhookRecord: existing,
        updatedPlan: existingPlan,
        paymentRecord: existingPayment,
      };
    }
  }

  processedStripeEventIds.add(event.id);

  if (event.type === 'payment_intent.succeeded') {
    const pi = event.data.object as Stripe.PaymentIntent;
    const meta = pi.metadata || {};
    const tripId = meta.tripId || initialPlan.id;
    const depositPercentage = Number(meta.depositPercentage) || 25;
    const paymentMode: 'deposit' | 'full' =
      meta.paymentMode === 'full' || depositPercentage >= 100 ? 'full' : 'deposit';
    const totalTripCents = Number(meta.totalTripCents) || pi.amount;
    const remainingBalanceCents = Math.max(0, totalTripCents - pi.amount);
    const balanceDueDate = meta.balanceDueDate || '2027-03-15';

    const plan = tripStore.get(tripId);
    let flightRef = generateBookingRef('AIR');
    let hotelRef = generateBookingRef('HTL');
    const activityRefs: string[] = [];

    if (plan) {
      plan.paymentStatus = paymentMode === 'full' ? 'paid_in_full' : 'deposit_paid';
      plan.depositPercentage = (
        depositPercentage === 50 ? 50 : depositPercentage === 100 ? 100 : 25
      );
      plan.lastUpdated = new Date().toISOString();

      plan.flights = plan.flights.map((f) => {
        if (f.selected) {
          flightRef = f.bookingRef || generateBookingRef('EXP-FLT');
          return { ...f, bookingRef: flightRef };
        }
        return f;
      });

      plan.hotels = plan.hotels.map((h) => {
        if (h.selected) {
          const prefix = h.partner === 'Agoda' ? 'AGD' : 'EXP';
          hotelRef = h.bookingRef || generateBookingRef(prefix);
          return { ...h, bookingRef: hotelRef };
        }
        return h;
      });

      plan.activities = plan.activities.map((a) => {
        if (a.selected) {
          const ref = a.bookingRef || generateBookingRef('ACT');
          activityRefs.push(ref);
          return { ...a, bookingRef: ref };
        }
        return a;
      });

      tripStore.set(tripId, plan);
    }

    const nowIso = new Date().toISOString();
    const paymentRecord: PaymentRecord = {
      paymentIntentId: pi.id,
      tripId,
      status: 'succeeded',
      amountPaidCents: pi.amount,
      totalTripCents,
      remainingBalanceCents,
      depositPercentage,
      paymentMode,
      balanceDueDate,
      receiptEmail: pi.receipt_email || stripeAccountEmail,
      createdAt: new Date((pi.created || Math.floor(Date.now() / 1000)) * 1000).toISOString(),
      confirmedAt: nowIso,
      confirmationCodes: {
        flight: flightRef,
        hotel: hotelRef,
        activities: activityRefs,
      },
    };
    paymentStore.set(tripId, paymentRecord);

    const amountFormatted = `$${(pi.amount / 100).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
    const balanceFormatted = `$${(remainingBalanceCents / 100).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;

    const webhookRecord: WebhookEventRecord = {
      id: `whk_${crypto.randomBytes(4).toString('hex')}`,
      stripeEventId: event.id,
      type: event.type,
      receivedAt: nowIso,
      verified: true,
      verificationMethod,
      paymentIntentId: pi.id,
      tripId,
      amountCents: pi.amount,
      currency: (pi.currency || 'usd').toUpperCase(),
      paymentMode,
      depositPercentage,
      summary:
        paymentMode === 'deposit'
          ? `Deposit of ${amountFormatted} (${depositPercentage}%) verified. Remaining balance ${balanceFormatted} scheduled for ${balanceDueDate}. Issued refs ${flightRef} & ${hotelRef}.`
          : `Full payment of ${amountFormatted} verified. Issued confirmed refs ${flightRef} & ${hotelRef}.`,
      payloadPreview: {
        id: event.id,
        type: event.type,
        livemode: event.livemode,
        data: {
          object: {
            id: pi.id,
            amount: pi.amount,
            currency: pi.currency,
            status: pi.status,
            receipt_email: pi.receipt_email || stripeAccountEmail,
            metadata: meta,
          },
        },
      },
    };

    webhookEvents.unshift(webhookRecord);
    if (webhookEvents.length > 30) webhookEvents.pop();

    const settlementRun: SwarmRun = {
      id: `run-whk-${Date.now()}`,
      trigger: 'webhook_settlement',
      userPrompt: `Automated Stripe webhook settlement for ${pi.id} (${paymentMode === 'deposit' ? `${depositPercentage}% deposit` : 'full payment'})`,
      startedAt: nowIso,
      completedAt: nowIso,
      status: 'completed',
      steps: [
        {
          id: `step-whk-1-${Date.now()}`,
          agentId: 'payment_agent',
          agentName: 'Booking & Stripe Agent',
          role: 'Webhook Verification & Voucher Issuance',
          status: 'completed',
          action: 'Verified Stripe signature & processed payment_intent.succeeded',
          detail: `Webhook ${event.id} verified via HMAC-SHA256. Captured ${amountFormatted} (${paymentMode}).`,
          toolUsed: 'stripe_webhook_handler',
          startedAt: nowIso,
          completedAt: nowIso,
          durationMs: 140,
          handoffTo: ['flight_agent', 'hotel_agent', 'experience_agent'],
          outputSummary: `Payment confirmed (${pi.id}). Triggering automated partner voucher issuance.`,
        },
        {
          id: `step-whk-2-${Date.now()}`,
          agentId: 'flight_agent',
          agentName: 'Flight Search Agent',
          role: 'Airline Ticketing Hold',
          status: 'completed',
          action: `Locked flight reservation ${flightRef}`,
          detail: `Secured seats under ${paymentMode === 'deposit' ? 'deposit hold protection' : 'full ticket issuance'}.`,
          toolUsed: 'expedia_flight_hold',
          startedAt: nowIso,
          completedAt: nowIso,
          durationMs: 210,
          handoffTo: [],
          outputSummary: `Flight PNR ${flightRef} confirmed.`,
        },
        {
          id: `step-whk-3-${Date.now()}`,
          agentId: 'hotel_agent',
          agentName: 'Hotel & Stay Agent',
          role: 'Expedia / Agoda Partner Reservation',
          status: 'completed',
          action: `Confirmed partner stay voucher ${hotelRef}`,
          detail:
            paymentMode === 'deposit'
              ? `Room guaranteed with ${depositPercentage}% deposit; balance due ${balanceDueDate}.`
              : 'Room fully prepaid with instant partner confirmation.',
          toolUsed: 'expedia_agoda_booking_commit',
          startedAt: nowIso,
          completedAt: nowIso,
          durationMs: 240,
          handoffTo: [],
          outputSummary: `Hotel voucher ${hotelRef} issued.`,
        },
        {
          id: `step-whk-4-${Date.now()}`,
          agentId: 'experience_agent',
          agentName: 'Experiences & Geo Agent',
          role: 'Activity Tickets & Schedule Sync',
          status: 'completed',
          action: `Issued ${activityRefs.length} experience booking passes`,
          detail: 'Synced confirmed QR passes and departure times to the itinerary calendar.',
          toolUsed: 'experience_ticket_issuer',
          startedAt: nowIso,
          completedAt: nowIso,
          durationMs: 180,
          handoffTo: [],
          outputSummary: `${activityRefs.length} activity confirmations attached to itinerary.`,
        },
      ],
    };

    const existingRuns = swarmRunStore.get(tripId) || [];
    swarmRunStore.set(tripId, [settlementRun, ...existingRuns]);

    broadcastWebhookEvent(webhookRecord, plan, paymentRecord);

    return {
      webhookRecord,
      updatedPlan: plan,
      paymentRecord,
      swarmRun: settlementRun,
    };
  }

  // Handle other events (e.g. payment_intent.payment_failed) cleanly
  const obj = event.data.object as {
    id?: string;
    amount?: number;
    currency?: string;
    metadata?: Record<string, string>;
  };
  const fallbackRecord: WebhookEventRecord = {
    id: `whk_${crypto.randomBytes(4).toString('hex')}`,
    stripeEventId: event.id,
    type: event.type,
    receivedAt: new Date().toISOString(),
    verified: true,
    verificationMethod,
    paymentIntentId: obj.id || 'unknown',
    tripId: obj.metadata?.tripId || initialPlan.id,
    amountCents: obj.amount || 0,
    currency: (obj.currency || 'usd').toUpperCase(),
    paymentMode: 'deposit',
    depositPercentage: Number(obj.metadata?.depositPercentage) || 25,
    summary: `Received and verified Stripe event ${event.type}.`,
    payloadPreview: { id: event.id, type: event.type },
  };
  webhookEvents.unshift(fallbackRecord);
  broadcastWebhookEvent(fallbackRecord);
  return { webhookRecord: fallbackRecord };
}

// Structured Gemini response schema for travel planning & natural-language feedback edits
const travelAgentResponseSchema = {
  type: Type.OBJECT,
  properties: {
    assistantReply: {
      type: Type.STRING,
      description: 'Concise, helpful natural-language response explaining the new plan or exact changes applied from user feedback.',
    },
    appliedChanges: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '2 to 4 short plain-English bullet summaries of what was created or updated.',
    },
    suggestedFollowups: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '3 natural-language feedback prompts the user could ask next.',
    },
    agentTraces: {
      type: Type.OBJECT,
      properties: {
        orchestratorAction: { type: Type.STRING },
        orchestratorDetail: { type: Type.STRING },
        orchestratorOutput: { type: Type.STRING },
        flightAction: { type: Type.STRING },
        flightDetail: { type: Type.STRING },
        flightOutput: { type: Type.STRING },
        hotelAction: { type: Type.STRING },
        hotelDetail: { type: Type.STRING },
        hotelOutput: { type: Type.STRING },
        experienceAction: { type: Type.STRING },
        experienceDetail: { type: Type.STRING },
        experienceOutput: { type: Type.STRING },
        paymentAction: { type: Type.STRING },
        paymentDetail: { type: Type.STRING },
        paymentOutput: { type: Type.STRING },
      },
      required: [
        'orchestratorAction',
        'orchestratorDetail',
        'orchestratorOutput',
        'flightAction',
        'flightDetail',
        'flightOutput',
        'hotelAction',
        'hotelDetail',
        'hotelOutput',
        'experienceAction',
        'experienceDetail',
        'experienceOutput',
        'paymentAction',
        'paymentDetail',
        'paymentOutput',
      ],
    },
    plan: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING },
        destination: { type: Type.STRING },
        country: { type: Type.STRING },
        origin: { type: Type.STRING },
        startDate: { type: Type.STRING, description: 'YYYY-MM-DD' },
        endDate: { type: Type.STRING, description: 'YYYY-MM-DD' },
        travelers: { type: Type.INTEGER },
        summary: { type: Type.STRING },
        balanceDueDate: { type: Type.STRING, description: 'YYYY-MM-DD, roughly 28 days before startDate' },
        flights: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              airline: { type: Type.STRING },
              flightNumber: { type: Type.STRING },
              cabin: { type: Type.STRING },
              partner: { type: Type.STRING, description: 'Expedia Flights or Direct Airline' },
              departureAirport: { type: Type.STRING },
              departureCity: { type: Type.STRING },
              arrivalAirport: { type: Type.STRING },
              arrivalCity: { type: Type.STRING },
              departureDate: { type: Type.STRING },
              departureTime: { type: Type.STRING },
              arrivalTime: { type: Type.STRING },
              returnDate: { type: Type.STRING },
              returnDepartureTime: { type: Type.STRING },
              returnArrivalTime: { type: Type.STRING },
              duration: { type: Type.STRING },
              stops: { type: Type.INTEGER },
              pricePerTraveler: { type: Type.NUMBER },
              totalPrice: { type: Type.NUMBER },
              refundable: { type: Type.BOOLEAN },
              baggageIncluded: { type: Type.STRING },
              departureLat: { type: Type.NUMBER },
              departureLng: { type: Type.NUMBER },
              arrivalLat: { type: Type.NUMBER },
              arrivalLng: { type: Type.NUMBER },
              selected: { type: Type.BOOLEAN },
            },
            required: [
              'id',
              'airline',
              'flightNumber',
              'cabin',
              'partner',
              'departureAirport',
              'departureCity',
              'arrivalAirport',
              'arrivalCity',
              'departureDate',
              'departureTime',
              'arrivalTime',
              'returnDate',
              'returnDepartureTime',
              'returnArrivalTime',
              'duration',
              'stops',
              'pricePerTraveler',
              'totalPrice',
              'refundable',
              'baggageIncluded',
              'departureLat',
              'departureLng',
              'arrivalLat',
              'arrivalLng',
              'selected',
            ],
          },
        },
        hotels: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              name: { type: Type.STRING },
              partner: { type: Type.STRING, description: 'Expedia or Agoda' },
              partnerPropertyId: { type: Type.STRING },
              neighborhood: { type: Type.STRING },
              address: { type: Type.STRING },
              rating: { type: Type.NUMBER },
              reviewCount: { type: Type.INTEGER },
              stars: { type: Type.INTEGER },
              roomType: { type: Type.STRING },
              checkIn: { type: Type.STRING },
              checkOut: { type: Type.STRING },
              nights: { type: Type.INTEGER },
              pricePerNight: { type: Type.NUMBER },
              totalPrice: { type: Type.NUMBER },
              freeCancellation: { type: Type.BOOLEAN },
              cancellationDeadline: { type: Type.STRING },
              breakfastIncluded: { type: Type.BOOLEAN },
              amenities: { type: Type.ARRAY, items: { type: Type.STRING } },
              lat: { type: Type.NUMBER },
              lng: { type: Type.NUMBER },
              selected: { type: Type.BOOLEAN },
            },
            required: [
              'id',
              'name',
              'partner',
              'partnerPropertyId',
              'neighborhood',
              'address',
              'rating',
              'reviewCount',
              'stars',
              'roomType',
              'checkIn',
              'checkOut',
              'nights',
              'pricePerNight',
              'totalPrice',
              'freeCancellation',
              'cancellationDeadline',
              'breakfastIncluded',
              'amenities',
              'lat',
              'lng',
              'selected',
            ],
          },
        },
        days: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              dayNumber: { type: Type.INTEGER },
              date: { type: Type.STRING },
              title: { type: Type.STRING },
              summary: { type: Type.STRING },
              transitNotes: { type: Type.STRING },
            },
            required: ['dayNumber', 'date', 'title', 'summary', 'transitNotes'],
          },
        },
        activities: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              dayNumber: { type: Type.INTEGER },
              date: { type: Type.STRING },
              startTime: { type: Type.STRING },
              endTime: { type: Type.STRING },
              title: { type: Type.STRING },
              category: { type: Type.STRING, description: 'Culture, Dining, Transit, Nature, or Experience' },
              provider: { type: Type.STRING, description: 'Expedia Experiences, Agoda Activities, or Local Concierge' },
              location: { type: Type.STRING },
              neighborhood: { type: Type.STRING },
              description: { type: Type.STRING },
              pricePerTraveler: { type: Type.NUMBER },
              totalPrice: { type: Type.NUMBER },
              durationMinutes: { type: Type.INTEGER },
              lat: { type: Type.NUMBER },
              lng: { type: Type.NUMBER },
              selected: { type: Type.BOOLEAN },
            },
            required: [
              'id',
              'dayNumber',
              'date',
              'startTime',
              'endTime',
              'title',
              'category',
              'provider',
              'location',
              'neighborhood',
              'description',
              'pricePerTraveler',
              'totalPrice',
              'durationMinutes',
              'lat',
              'lng',
              'selected',
            ],
          },
        },
      },
      required: [
        'title',
        'destination',
        'country',
        'origin',
        'startDate',
        'endDate',
        'travelers',
        'summary',
        'balanceDueDate',
        'flights',
        'hotels',
        'days',
        'activities',
      ],
    },
  },
  required: [
    'assistantReply',
    'appliedChanges',
    'suggestedFollowups',
    'agentTraces',
    'plan',
  ],
};

function sanitizeCategory(raw: string): 'Culture' | 'Dining' | 'Transit' | 'Nature' | 'Experience' {
  const valid = ['Culture', 'Dining', 'Transit', 'Nature', 'Experience'] as const;
  return (valid.find((v) => v.toLowerCase() === raw?.toLowerCase()) || 'Experience');
}

function sanitizeActivityProvider(raw: string): 'Expedia Experiences' | 'Agoda Activities' | 'Local Concierge' {
  if (raw?.toLowerCase().includes('agoda')) return 'Agoda Activities';
  if (raw?.toLowerCase().includes('expedia')) return 'Expedia Experiences';
  return 'Local Concierge';
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // Security guard: block any HTTP attempt to read .env files
  app.use((req, res, next) => {
    if (req.path.includes('.env')) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    next();
  });

  // =========================================================================
  // Stripe Webhook Endpoint — MUST be registered BEFORE express.json() so
  // Stripe signature verification receives the exact raw request Buffer.
  // =========================================================================
  app.post(
    '/api/stripe/webhook',
    express.raw({ type: 'application/json' }),
    (req, res) => {
      if (!stripe) {
        res.status(500).json({ error: 'Stripe is not configured on the server.' });
        return;
      }

      const sig = req.headers['stripe-signature'];
      if (!sig || typeof sig !== 'string') {
        res.status(400).json({ error: 'Missing stripe-signature header.' });
        return;
      }

      let event: Stripe.Event;
      try {
        event = stripe.webhooks.constructEvent(req.body, sig, activeWebhookSecret);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Invalid signature';
        res.status(400).json({ error: `Webhook signature verification failed: ${message}` });
        return;
      }

      const dispatchSource =
        req.headers['x-meridian-dispatch'] === 'sandbox-verified'
          ? 'sandbox_verified_dispatch'
          : 'stripe_signature';

      const result = processVerifiedStripeEvent(event, dispatchSource);
      res.json({
        received: true,
        eventId: event.id,
        webhookRecord: result.webhookRecord,
      });
    }
  );

  app.use(express.json({ limit: '2mb' }));

  // =========================================================================
  // Trip & Pricing State API
  // =========================================================================
  app.get('/api/plan', (req, res) => {
    const tripId = typeof req.query.tripId === 'string' ? req.query.tripId : initialPlan.id;
    const plan = tripStore.get(tripId) || initialPlan;
    const pricing = calculateTripPricing(plan);
    const runs = swarmRunStore.get(plan.id) || [];
    const payment = paymentStore.get(plan.id) || null;
    res.json({
      plan,
      pricing,
      swarmRuns: runs,
      payment,
      webhookEvents: webhookEvents.filter((e) => e.tripId === plan.id),
    });
  });

  app.post('/api/trips/sync', (req, res) => {
    const { tripId, selectedFlightId, selectedHotelId, selectedActivityIds, depositPercentage } =
      req.body || {};

    if (typeof tripId !== 'string' || !tripStore.has(tripId)) {
      res.status(404).json({ error: 'Trip not found.' });
      return;
    }

    const plan = tripStore.get(tripId)!;

    if (typeof selectedFlightId === 'string') {
      const exists = plan.flights.some((f) => f.id === selectedFlightId);
      if (exists) {
        plan.flights = plan.flights.map((f) => ({
          ...f,
          selected: f.id === selectedFlightId,
        }));
      }
    }

    if (typeof selectedHotelId === 'string') {
      const exists = plan.hotels.some((h) => h.id === selectedHotelId);
      if (exists) {
        plan.hotels = plan.hotels.map((h) => ({
          ...h,
          selected: h.id === selectedHotelId,
        }));
      }
    }

    if (Array.isArray(selectedActivityIds)) {
      const idSet = new Set(selectedActivityIds.filter((x): x is string => typeof x === 'string'));
      plan.activities = plan.activities.map((a) => ({
        ...a,
        selected: idSet.has(a.id),
      }));
    }

    if (depositPercentage === 25 || depositPercentage === 50 || depositPercentage === 100) {
      plan.depositPercentage = depositPercentage;
    }

    plan.lastUpdated = new Date().toISOString();
    tripStore.set(tripId, plan);

    res.json({
      plan,
      pricing: calculateTripPricing(plan),
    });
  });

  // =========================================================================
  // Multi-Agent Swarm Chat Endpoint (SSE Streaming + Gemini 4 Hydrogen)
  // =========================================================================
  app.post('/api/chat', async (req, res) => {
    const { message, tripId, conversationHistory } = req.body || {};

    if (typeof message !== 'string' || !message.trim() || message.length > 2000) {
      res.status(400).json({ error: 'Please provide a valid travel request or feedback message.' });
      return;
    }

    const activeTripId = typeof tripId === 'string' && tripStore.has(tripId) ? tripId : initialPlan.id;
    const currentPlan = tripStore.get(activeTripId) || initialPlan;

    // Set up Server-Sent Events stream for live Swarm UI updates
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (eventName: string, data: unknown) => {
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    const runId = `run-${Date.now()}`;
    const runStartedAt = new Date().toISOString();

    const createStep = (
      agentId: SwarmAgentId,
      agentName: string,
      role: string,
      status: SwarmStep['status'],
      action: string,
      detail: string,
      toolUsed: string,
      handoffTo: SwarmAgentId[] = []
    ): SwarmStep => ({
      id: `${runId}-${agentId}`,
      agentId,
      agentName,
      role,
      status,
      action,
      detail,
      toolUsed,
      startedAt: new Date().toISOString(),
      handoffTo,
    });

    const liveRun: SwarmRun = {
      id: runId,
      trigger: 'user_feedback',
      userPrompt: message.trim(),
      startedAt: runStartedAt,
      status: 'running',
      steps: [
        createStep(
          'orchestrator',
          'Trip Orchestrator',
          'Lead Planner & Constraint Router',
          'running',
          'Analyzing your request and itinerary constraints',
          `Evaluating "${message.trim().slice(0, 120)}" against current ${currentPlan.destination} plan.`,
          'intent_decomposer',
          ['flight_agent', 'hotel_agent', 'experience_agent']
        ),
        createStep(
          'flight_agent',
          'Flight Search Agent',
          'Airline Routing & Fare Optimization',
          'idle',
          'Standing by for route dispatch',
          'Waiting for Orchestrator routing constraints.',
          'expedia_flights_search',
          ['payment_agent']
        ),
        createStep(
          'hotel_agent',
          'Hotel & Stay Agent',
          'Expedia & Agoda Inventory Curator',
          'idle',
          'Standing by for property search',
          'Waiting for Orchestrator stay preferences.',
          'expedia_agoda_inventory',
          ['experience_agent', 'payment_agent']
        ),
        createStep(
          'experience_agent',
          'Experiences & Geo Agent',
          'Spatial Clustering & Calendar Scheduler',
          'idle',
          'Standing by for geo-clustering',
          'Waiting for itinerary coordinates and daily pace.',
          'geo_itinerary_scheduler',
          ['payment_agent']
        ),
        createStep(
          'payment_agent',
          'Booking & Stripe Agent',
          'Deposit Calculation & Webhook Settlement',
          'idle',
          'Standing by for pricing recalculation',
          'Will recompute 25% / 50% / 100% deposit tiers once itinerary finalizes.',
          'stripe_deposit_calculator',
          []
        ),
      ],
    };

    sendEvent('swarm_update', liveRun);

    const updateStep = (agentId: SwarmAgentId, patch: Partial<SwarmStep>) => {
      liveRun.steps = liveRun.steps.map((s) =>
        s.agentId === agentId ? { ...s, ...patch } : s
      );
      sendEvent('swarm_update', liveRun);
    };

    try {
      const ai = getGeminiClient();

      // Keep SSE connection alive across proxies while LLM generates structured plan
      const keepAliveTimer = setInterval(() => {
        try {
          res.write(': keepalive\n\n');
        } catch {
          // Ignore write errors if client disconnected
        }
      }, 8000);

      // Advance orchestrator -> dispatch subagents visually while Gemini executes
      const stageTimer1 = setTimeout(() => {
        updateStep('orchestrator', {
          status: 'completed',
          completedAt: new Date().toISOString(),
          durationMs: 650,
          outputSummary: 'Dispatched parallel tasks to Flight, Expedia/Agoda Hotel, and Geo Experience subagents.',
        });
        updateStep('flight_agent', {
          status: 'running',
          action: 'Querying airlines & Expedia Flights inventory',
          detail: 'Checking schedules, nonstop options, refundable fares, and airport coordinates.',
          startedAt: new Date().toISOString(),
        });
        updateStep('hotel_agent', {
          status: 'running',
          action: 'Searching Expedia & Agoda partner stays',
          detail: 'Comparing nightly rates, cancellation policies, ratings, and neighborhood locations.',
          startedAt: new Date().toISOString(),
        });
        updateStep('experience_agent', {
          status: 'running',
          action: 'Clustering map coordinates & daily calendar blocks',
          detail: 'Scheduling activities with realistic transit windows and exact latitude/longitude.',
          startedAt: new Date().toISOString(),
        });
      }, 650);

      const historySummary = Array.isArray(conversationHistory)
        ? conversationHistory
            .slice(-6)
            .map((m: { role?: string; content?: string }) => `${m.role}: ${m.content}`)
            .join('\n')
        : '';

      const systemInstruction = `You are the multi-agent travel orchestration engine behind Meridian.
You coordinate 5 specialist agents:
1. Trip Orchestrator (parses requests & feedback)
2. Flight Search Agent (Expedia Flights & Direct Airlines, accurate airport lat/lng)
3. Hotel & Stay Agent (Expedia & Agoda properties, accurate real-world hotel names or realistic neighborhood boutique stays, accurate lat/lng, partnerPropertyId formatted like EXP-XXX-12345 or AGD-XXX-12345)
4. Experiences & Geo Agent (daily geo-clustered itinerary with realistic startTime/endTime in HH:MM 24h format, accurate lat/lng coordinates for every activity so the interactive map plots real locations)
5. Booking & Stripe Agent (verifies pricing math for 25% deposit, 50% deposit, and full payment)

Rules:
- If the user provides feedback on the current trip (e.g., swap hotel, lower budget, make a day more relaxed, add an activity, change flight time or cabin, change traveler count), preserve the rest of the current plan and apply their requested changes accurately.
- If the user asks to plan a trip to a NEW destination, generate a complete, coherent 3-to-5-day itinerary for that new destination with 2 flight options (1 selected), 3 hotel options mixing Expedia and Agoda (1 selected), 3-5 itinerary days, and 6-10 activities across those days with accurate real-world latitude/longitude coordinates.
- Always ensure exactly 1 flight has selected=true and exactly 1 hotel has selected=true.
- Always ensure totalPrice = pricePerTraveler * travelers (for flights and activities) and totalPrice = pricePerNight * nights (for hotels).
- Keep all agentTraces crisp, specific, and grounded in the actual user prompt and changes made.
- Use clean natural English prose (no markdown headers or code symbols).`;

      const prompt = `Current Travel Plan JSON:
${JSON.stringify({
  title: currentPlan.title,
  destination: currentPlan.destination,
  country: currentPlan.country,
  origin: currentPlan.origin,
  startDate: currentPlan.startDate,
  endDate: currentPlan.endDate,
  travelers: currentPlan.travelers,
  flights: currentPlan.flights,
  hotels: currentPlan.hotels,
  days: currentPlan.days,
  activities: currentPlan.activities,
})}

Recent Conversation:
${historySummary || 'None'}

Latest User Message:
${message.trim()}`;

      // Resilient Gemini execution: fast high-availability primary model with
      // exponential backoff retries and automatic failover on 503/429 spikes.
      const modelCandidates: Array<{
        model: string;
        thinkingConfig?: { thinkingLevel: ThinkingLevel };
      }> = [
        { model: 'gemini-3.5-flash-lite' },
        {
          model: 'gemini-4-hydrogen',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      ];

      let responseText: string | undefined;
      let lastError: unknown = null;

      const isTransientError = (error: unknown): boolean => {
        const msg = error instanceof Error ? error.message : String(error);
        const status =
          typeof error === 'object' && error !== null && 'status' in error
            ? Number((error as { status?: unknown }).status)
            : 0;
        return (
          status === 503 ||
          status === 429 ||
          status === 500 ||
          status === 502 ||
          status === 504 ||
          /503|429|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|overloaded|ETIMEDOUT|ECONNRESET/i.test(
            msg
          )
        );
      };

      try {
        outer: for (const candidate of modelCandidates) {
          for (let attempt = 1; attempt <= 2; attempt++) {
            try {
              const resGen = await ai.models.generateContent({
                model: candidate.model,
                contents: prompt,
                config: {
                  systemInstruction,
                  responseMimeType: 'application/json',
                  responseSchema: travelAgentResponseSchema,
                  ...(candidate.thinkingConfig
                    ? { thinkingConfig: candidate.thinkingConfig }
                    : {}),
                },
              });
              const text = resGen.text?.trim();
              if (text) {
                responseText = text;
                break outer;
              }
              throw new Error('Model returned an empty response.');
            } catch (callErr) {
              lastError = callErr;
              if (!isTransientError(callErr)) {
                break outer;
              }
              if (attempt < 2) {
                await new Promise((resolve) =>
                  setTimeout(resolve, 700 * attempt)
                );
              }
            }
          }
        }
      } finally {
        clearTimeout(stageTimer1);
        clearInterval(keepAliveTimer);
      }

      const rawText = responseText;
      if (!rawText) {
        throw lastError || new Error('Model returned an empty response.');
      }

      const parsed = JSON.parse(rawText);
      const traces = parsed.agentTraces;
      const incoming = parsed.plan;

      const isKyoto =
        String(incoming.destination || '')
          .toLowerCase()
          .includes('kyoto');

      const normalizedFlights = (incoming.flights || []).map(
        (f: Record<string, unknown>, idx: number) => ({
          id: String(f.id || `flt-${idx + 1}`),
          airline: String(f.airline || 'Partner Airline'),
          flightNumber: String(f.flightNumber || 'MR 101'),
          cabin: String(f.cabin || 'Economy'),
          partner:
            String(f.partner || '').includes('Direct')
              ? ('Direct Airline' as const)
              : ('Expedia Flights' as const),
          departureAirport: String(f.departureAirport || 'SFO'),
          departureCity: String(f.departureCity || incoming.origin || 'San Francisco'),
          arrivalAirport: String(f.arrivalAirport || 'DST'),
          arrivalCity: String(f.arrivalCity || incoming.destination || 'Destination'),
          departureDate: String(f.departureDate || incoming.startDate),
          departureTime: String(f.departureTime || '10:00'),
          arrivalTime: String(f.arrivalTime || '16:30'),
          returnDate: String(f.returnDate || incoming.endDate),
          returnDepartureTime: String(f.returnDepartureTime || '14:00'),
          returnArrivalTime: String(f.returnArrivalTime || '18:30'),
          duration: String(f.duration || '8h 30m'),
          stops: Number(f.stops) || 0,
          pricePerTraveler: Math.max(80, Number(f.pricePerTraveler) || 650),
          totalPrice: Math.max(80, Number(f.totalPrice) || 1300),
          refundable: Boolean(f.refundable),
          baggageIncluded: String(f.baggageIncluded || '1 checked bag + carry-on'),
          departureCoords: {
            lat: Number(f.departureLat) || 37.6213,
            lng: Number(f.departureLng) || -122.379,
          },
          arrivalCoords: {
            lat: Number(f.arrivalLat) || 35.0116,
            lng: Number(f.arrivalLng) || 135.7681,
          },
          selected: Boolean(f.selected),
        })
      );

      if (normalizedFlights.length > 0 && !normalizedFlights.some((f: { selected: boolean }) => f.selected)) {
        normalizedFlights[0].selected = true;
      }

      const normalizedHotels = (incoming.hotels || []).map(
        (h: Record<string, unknown>, idx: number) => ({
          id: String(h.id || `htl-${idx + 1}`),
          name: String(h.name || 'Boutique Partner Hotel'),
          partner:
            String(h.partner || '').toLowerCase().includes('agoda')
              ? ('Agoda' as const)
              : ('Expedia' as const),
          partnerPropertyId: String(
            h.partnerPropertyId ||
              `${String(h.partner || '').toLowerCase().includes('agoda') ? 'AGD' : 'EXP'}-${10000 + idx * 711}`
          ),
          neighborhood: String(h.neighborhood || 'City Center'),
          address: String(h.address || `${incoming.destination}`),
          rating: Math.min(10, Math.max(7, Number(h.rating) || 9.1)),
          reviewCount: Math.max(40, Number(h.reviewCount) || 340),
          stars: Math.min(5, Math.max(3, Number(h.stars) || 4)),
          roomType: String(h.roomType || 'Deluxe King Room'),
          checkIn: String(h.checkIn || incoming.startDate),
          checkOut: String(h.checkOut || incoming.endDate),
          nights: Math.max(1, Number(h.nights) || 4),
          pricePerNight: Math.max(75, Number(h.pricePerNight) || 260),
          totalPrice: Math.max(75, Number(h.totalPrice) || 1040),
          freeCancellation: Boolean(h.freeCancellation),
          cancellationDeadline: String(h.cancellationDeadline || incoming.balanceDueDate),
          breakfastIncluded: Boolean(h.breakfastIncluded),
          amenities: Array.isArray(h.amenities)
            ? h.amenities.map((x) => String(x)).slice(0, 5)
            : ['Wi-Fi', 'Concierge'],
          coords: {
            lat: Number(h.lat) || 35.0088,
            lng: Number(h.lng) || 135.7594,
          },
          selected: Boolean(h.selected),
          imageUrl: isKyoto ? HOTEL_SUITE_IMG : undefined,
        })
      );

      if (normalizedHotels.length > 0 && !normalizedHotels.some((h: { selected: boolean }) => h.selected)) {
        normalizedHotels[0].selected = true;
      }

      const normalizedActivities = (incoming.activities || []).map(
        (a: Record<string, unknown>, idx: number) => ({
          id: String(a.id || `act-${idx + 1}`),
          dayNumber: Math.max(1, Number(a.dayNumber) || 1),
          date: String(a.date || incoming.startDate),
          startTime: String(a.startTime || '10:00'),
          endTime: String(a.endTime || '12:00'),
          title: String(a.title || 'Guided Experience'),
          category: sanitizeCategory(String(a.category || 'Experience')),
          provider: sanitizeActivityProvider(String(a.provider || 'Expedia Experiences')),
          location: String(a.location || incoming.destination),
          neighborhood: String(a.neighborhood || 'Central'),
          description: String(a.description || ''),
          pricePerTraveler: Math.max(0, Number(a.pricePerTraveler) || 65),
          totalPrice: Math.max(0, Number(a.totalPrice) || 130),
          durationMinutes: Math.max(30, Number(a.durationMinutes) || 120),
          coords: {
            lat: Number(a.lat) || normalizedHotels[0]?.coords.lat || 35.0088,
            lng: Number(a.lng) || normalizedHotels[0]?.coords.lng || 135.7594,
          },
          selected: a.selected === false ? false : true,
          imageUrl: isKyoto && sanitizeCategory(String(a.category)) === 'Dining' ? DINING_KYOTO_IMG : undefined,
        })
      );

      const updatedPlan: TravelPlan = {
        id: currentPlan.id,
        title: String(incoming.title || currentPlan.title),
        destination: String(incoming.destination || currentPlan.destination),
        country: String(incoming.country || currentPlan.country),
        origin: String(incoming.origin || currentPlan.origin),
        startDate: String(incoming.startDate || currentPlan.startDate),
        endDate: String(incoming.endDate || currentPlan.endDate),
        travelers: Math.max(1, Math.min(12, Number(incoming.travelers) || currentPlan.travelers)),
        summary: String(incoming.summary || currentPlan.summary),
        currency: 'USD',
        heroImageUrl: isKyoto ? HERO_KYOTO_IMG : undefined,
        flights: normalizedFlights,
        hotels: normalizedHotels,
        days: Array.isArray(incoming.days) ? incoming.days : currentPlan.days,
        activities: normalizedActivities,
        depositPercentage: currentPlan.depositPercentage,
        paymentStatus: 'unpaid',
        balanceDueDate: String(incoming.balanceDueDate || currentPlan.balanceDueDate),
        lastUpdated: new Date().toISOString(),
      };

      tripStore.set(updatedPlan.id, updatedPlan);
      const pricing = calculateTripPricing(updatedPlan);

      const nowIso = new Date().toISOString();
      const totalElapsed = Date.now() - new Date(runStartedAt).getTime();

      updateStep('orchestrator', {
        status: 'completed',
        action: traces.orchestratorAction,
        detail: traces.orchestratorDetail,
        outputSummary: traces.orchestratorOutput,
        completedAt: nowIso,
        durationMs: Math.max(420, Math.round(totalElapsed * 0.22)),
      });
      updateStep('flight_agent', {
        status: 'completed',
        action: traces.flightAction,
        detail: traces.flightDetail,
        outputSummary: traces.flightOutput,
        completedAt: nowIso,
        durationMs: Math.max(680, Math.round(totalElapsed * 0.34)),
      });
      updateStep('hotel_agent', {
        status: 'completed',
        action: traces.hotelAction,
        detail: traces.hotelDetail,
        outputSummary: traces.hotelOutput,
        completedAt: nowIso,
        durationMs: Math.max(760, Math.round(totalElapsed * 0.38)),
      });
      updateStep('experience_agent', {
        status: 'completed',
        action: traces.experienceAction,
        detail: traces.experienceDetail,
        outputSummary: traces.experienceOutput,
        completedAt: nowIso,
        durationMs: Math.max(710, Math.round(totalElapsed * 0.36)),
      });

      const deposit25 = (pricing.depositOptions[0].chargeNowCents / 100).toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
      const totalAmt = (pricing.totalTripCents / 100).toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });

      updateStep('payment_agent', {
        status: 'completed',
        action: traces.paymentAction,
        detail: traces.paymentDetail,
        outputSummary: `${traces.paymentOutput} Total $${totalAmt} · 25% deposit $${deposit25} ready for Stripe checkout.`,
        completedAt: nowIso,
        durationMs: 240,
      });

      liveRun.status = 'completed';
      liveRun.completedAt = nowIso;
      const existingRuns = swarmRunStore.get(updatedPlan.id) || [];
      swarmRunStore.set(updatedPlan.id, [liveRun, ...existingRuns]);

      sendEvent('swarm_update', liveRun);
      sendEvent('result', {
        plan: updatedPlan,
        pricing,
        swarmRun: liveRun,
        assistantMessage: {
          id: `msg-${Date.now()}`,
          role: 'assistant',
          content: parsed.assistantReply,
          timestamp: nowIso,
          swarmRunId: liveRun.id,
          appliedChanges: parsed.appliedChanges || [],
          suggestedFollowups: parsed.suggestedFollowups || [],
        },
      });
      res.end();
    } catch (err) {
      let errMsg = err instanceof Error ? err.message : 'Unable to reach travel planning agents.';
      try {
        const parsedErr = JSON.parse(errMsg);
        if (parsedErr?.error?.message) {
          errMsg = String(parsedErr.error.message);
        }
      } catch {
        // Keep plain-text error message
      }
      liveRun.status = 'error';
      liveRun.completedAt = new Date().toISOString();
      liveRun.steps = liveRun.steps.map((s) =>
        s.status === 'running' ? { ...s, status: 'error', detail: errMsg } : s
      );
      sendEvent('swarm_update', liveRun);
      sendEvent('error', { error: errMsg });
      res.end();
    }
  });

  // =========================================================================
  // Stripe Sandbox Config, Deposit PaymentIntent & Verified Webhook Dispatch
  // =========================================================================
  app.get('/api/stripe/config', (req, res) => {
    const appUrl =
      process.env.APP_URL?.trim() || `${req.protocol}://${req.get('host')}`;
    res.json({
      configured: Boolean(stripe && stripePublicKey),
      publishableKey: stripePublicKey,
      accountEmail: stripeAccountEmail,
      mode: stripePublicKey.startsWith('pk_test_') ? 'sandbox' : 'configured',
      webhookUrl: `${appUrl.replace(/\/$/, '')}/api/stripe/webhook`,
      webhookPath: '/api/stripe/webhook',
      webhookSecretConfiguredExternally: Boolean(configuredWebhookSecret),
    });
  });

  app.post('/api/stripe/create-payment-intent', async (req, res) => {
    if (!stripe) {
      res.status(503).json({
        error: 'Stripe sandbox credentials are not configured in .env.',
      });
      return;
    }

    const { tripId, depositPercentage, customerEmail } = req.body || {};
    const activeTripId = typeof tripId === 'string' && tripStore.has(tripId) ? tripId : initialPlan.id;
    const plan = tripStore.get(activeTripId)!;

    const validPct: 25 | 50 | 100 =
      depositPercentage === 50 ? 50 : depositPercentage === 100 ? 100 : 25;

    plan.depositPercentage = validPct;
    tripStore.set(activeTripId, plan);

    const pricing = calculateTripPricing(plan);
    const chosenOption =
      pricing.depositOptions.find((o) => o.percentage === validPct) ||
      pricing.depositOptions[0];

    if (chosenOption.chargeNowCents < 100) {
      res.status(400).json({ error: 'Selected itinerary total must be at least $1.00.' });
      return;
    }

    const receiptEmail =
      typeof customerEmail === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail.trim())
        ? customerEmail.trim()
        : stripeAccountEmail;

    const selectedHotel = plan.hotels.find((h) => h.selected);
    const selectedFlight = plan.flights.find((f) => f.selected);

    try {
      const paymentIntent = await stripe.paymentIntents.create({
        amount: chosenOption.chargeNowCents,
        currency: 'usd',
        automatic_payment_methods: {
          enabled: true,
          allow_redirects: 'never',
        },
        receipt_email: receiptEmail,
        description: `Meridian Travel ${
          chosenOption.paymentMode === 'deposit'
            ? `${validPct}% Deposit`
            : 'Full Booking'
        } — ${plan.title}`,
        metadata: {
          tripId: plan.id,
          destination: plan.destination,
          paymentMode: chosenOption.paymentMode,
          depositPercentage: String(validPct),
          totalTripCents: String(pricing.totalTripCents),
          remainingBalanceCents: String(chosenOption.remainingBalanceCents),
          balanceDueDate: plan.balanceDueDate,
          flightId: selectedFlight?.id || '',
          hotelId: selectedHotel?.id || '',
          hotelPartner: selectedHotel?.partner || '',
        },
      });

      res.json({
        clientSecret: paymentIntent.client_secret,
        paymentIntentId: paymentIntent.id,
        chargeNowCents: chosenOption.chargeNowCents,
        totalTripCents: pricing.totalTripCents,
        remainingBalanceCents: chosenOption.remainingBalanceCents,
        depositPercentage: validPct,
        paymentMode: chosenOption.paymentMode,
        balanceDueDate: plan.balanceDueDate,
        receiptEmail,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to create Stripe PaymentIntent.';
      res.status(502).json({ error: message });
    }
  });

  // Verifies real PaymentIntent status directly with Stripe API, then dispatches a
  // cryptographically signed payment_intent.succeeded webhook into /api/stripe/webhook
  app.post('/api/stripe/confirm-and-dispatch-webhook', async (req, res) => {
    if (!stripe) {
      res.status(503).json({ error: 'Stripe is not configured on the server.' });
      return;
    }

    const { paymentIntentId } = req.body || {};
    if (typeof paymentIntentId !== 'string' || !paymentIntentId.startsWith('pi_')) {
      res.status(400).json({ error: 'Valid Stripe paymentIntentId is required.' });
      return;
    }

    try {
      // Authoritative verification directly against Stripe Sandbox API
      const verifiedPi = await stripe.paymentIntents.retrieve(paymentIntentId);

      if (verifiedPi.status !== 'succeeded') {
        res.status(409).json({
          error: `PaymentIntent status is "${verifiedPi.status}". Webhook settlement only runs for succeeded payments.`,
        });
        return;
      }

      const tripId = verifiedPi.metadata?.tripId || initialPlan.id;

      // Check if external Stripe webhook already settled this PaymentIntent
      const existingWebhook = webhookEvents.find(
        (e) => e.paymentIntentId === verifiedPi.id && e.type === 'payment_intent.succeeded'
      );
      if (existingWebhook) {
        res.json({
          alreadyProcessed: true,
          webhookRecord: existingWebhook,
          plan: tripStore.get(tripId),
          payment: paymentStore.get(tripId),
          swarmRuns: swarmRunStore.get(tripId) || [],
        });
        return;
      }

      // Build authentic Stripe Event payload from the real verified PaymentIntent
      const stripeEventPayload = JSON.stringify({
        id: `evt_demo_${crypto.randomBytes(8).toString('hex')}`,
        object: 'event',
        api_version: '2025-02-24.acacia',
        created: Math.floor(Date.now() / 1000),
        livemode: false,
        type: 'payment_intent.succeeded',
        data: {
          object: verifiedPi,
        },
      });

      // Generate valid Stripe HMAC-SHA256 signature header using official Stripe SDK
      const testSignatureHeader = stripe.webhooks.generateTestHeaderString({
        payload: stripeEventPayload,
        secret: activeWebhookSecret,
      });

      // Dispatch through our actual /api/stripe/webhook HTTP endpoint!
      const webhookResponse = await fetch(`http://127.0.0.1:${PORT}/api/stripe/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'stripe-signature': testSignatureHeader,
          'x-meridian-dispatch': 'sandbox-verified',
        },
        body: stripeEventPayload,
      });

      if (!webhookResponse.ok) {
        const failBody = await webhookResponse.text();
        throw new Error(`Webhook dispatch failed: ${failBody}`);
      }

      const webhookResult = await webhookResponse.json();
      res.json({
        alreadyProcessed: false,
        webhookRecord: webhookResult.webhookRecord,
        plan: tripStore.get(tripId),
        payment: paymentStore.get(tripId),
        swarmRuns: swarmRunStore.get(tripId) || [],
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to verify Stripe payment and dispatch webhook.';
      res.status(502).json({ error: message });
    }
  });

  app.get('/api/webhooks', (req, res) => {
    const tripId = typeof req.query.tripId === 'string' ? req.query.tripId : undefined;
    const filtered = tripId
      ? webhookEvents.filter((e) => e.tripId === tripId)
      : webhookEvents;
    res.json({
      events: filtered,
      payment: tripId ? paymentStore.get(tripId) || null : null,
    });
  });

  app.get('/api/webhooks/stream', (_req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);
    webhookSubscribers.add(res);
    res.on('close', () => {
      webhookSubscribers.delete(res);
    });
  });

  // =========================================================================
  // Frontend Serving (Vite dev middleware in dev, dist/ static in prod)
  // =========================================================================
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Meridian server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Meridian server:', err);
  process.exit(1);
});
