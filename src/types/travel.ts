export type PartnerSource =
  | 'Expedia'
  | 'Agoda'
  | 'Expedia Flights'
  | 'Direct Airline'
  | 'Expedia Experiences'
  | 'Agoda Activities'
  | 'Local Concierge';

export interface GeoCoords {
  lat: number;
  lng: number;
}

export interface FlightOption {
  id: string;
  airline: string;
  flightNumber: string;
  cabin: string;
  partner: 'Expedia Flights' | 'Direct Airline';
  departureAirport: string;
  departureCity: string;
  arrivalAirport: string;
  arrivalCity: string;
  departureDate: string;
  departureTime: string;
  arrivalTime: string;
  returnDate: string;
  returnDepartureTime: string;
  returnArrivalTime: string;
  duration: string;
  stops: number;
  pricePerTraveler: number;
  totalPrice: number;
  refundable: boolean;
  baggageIncluded: string;
  departureCoords: GeoCoords;
  arrivalCoords: GeoCoords;
  selected: boolean;
  bookingRef?: string;
}

export interface HotelOption {
  id: string;
  name: string;
  partner: 'Expedia' | 'Agoda';
  partnerPropertyId: string;
  neighborhood: string;
  address: string;
  rating: number;
  reviewCount: number;
  stars: number;
  roomType: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  pricePerNight: number;
  totalPrice: number;
  freeCancellation: boolean;
  cancellationDeadline: string;
  breakfastIncluded: boolean;
  amenities: string[];
  coords: GeoCoords;
  selected: boolean;
  bookingRef?: string;
  imageUrl?: string;
}

export type ActivityCategory = 'Culture' | 'Dining' | 'Transit' | 'Nature' | 'Experience';

export interface ActivityItem {
  id: string;
  dayNumber: number;
  date: string;
  startTime: string;
  endTime: string;
  title: string;
  category: ActivityCategory;
  provider: 'Expedia Experiences' | 'Agoda Activities' | 'Local Concierge';
  location: string;
  neighborhood: string;
  description: string;
  pricePerTraveler: number;
  totalPrice: number;
  durationMinutes: number;
  coords: GeoCoords;
  selected: boolean;
  bookingRef?: string;
  imageUrl?: string;
}

export interface ItineraryDay {
  dayNumber: number;
  date: string;
  title: string;
  summary: string;
  transitNotes: string;
}

export type PaymentStatus = 'unpaid' | 'deposit_paid' | 'paid_in_full';

export interface TravelPlan {
  id: string;
  title: string;
  destination: string;
  country: string;
  origin: string;
  startDate: string;
  endDate: string;
  travelers: number;
  summary: string;
  currency: 'USD';
  heroImageUrl?: string;
  flights: FlightOption[];
  hotels: HotelOption[];
  activities: ActivityItem[];
  days: ItineraryDay[];
  depositPercentage: 25 | 50 | 100;
  paymentStatus: PaymentStatus;
  balanceDueDate: string;
  lastUpdated: string;
}

export type SwarmAgentId =
  | 'orchestrator'
  | 'flight_agent'
  | 'hotel_agent'
  | 'experience_agent'
  | 'payment_agent';

export type SwarmStepStatus = 'idle' | 'running' | 'completed' | 'error';

export interface SwarmStep {
  id: string;
  agentId: SwarmAgentId;
  agentName: string;
  role: string;
  status: SwarmStepStatus;
  action: string;
  detail: string;
  toolUsed: string;
  startedAt: string;
  completedAt?: string;
  durationMs?: number;
  handoffTo: SwarmAgentId[];
  outputSummary?: string;
}

export interface SwarmRun {
  id: string;
  trigger: 'initial_plan' | 'user_feedback' | 'booking_checkout' | 'webhook_settlement';
  userPrompt: string;
  startedAt: string;
  completedAt?: string;
  status: 'running' | 'completed' | 'error';
  steps: SwarmStep[];
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  swarmRunId?: string;
  appliedChanges?: string[];
  suggestedFollowups?: string[];
}

export interface WebhookEventRecord {
  id: string;
  stripeEventId: string;
  type: string;
  receivedAt: string;
  verified: boolean;
  verificationMethod: 'stripe_signature' | 'sandbox_verified_dispatch';
  paymentIntentId: string;
  tripId: string;
  amountCents: number;
  currency: string;
  paymentMode: 'deposit' | 'full';
  depositPercentage: number;
  summary: string;
  payloadPreview: Record<string, unknown>;
}

export interface PaymentRecord {
  paymentIntentId: string;
  tripId: string;
  status: 'succeeded' | 'processing' | 'failed';
  amountPaidCents: number;
  totalTripCents: number;
  remainingBalanceCents: number;
  depositPercentage: number;
  paymentMode: 'deposit' | 'full';
  balanceDueDate: string;
  receiptEmail: string;
  createdAt: string;
  confirmedAt: string;
  confirmationCodes: {
    flight: string;
    hotel: string;
    activities: string[];
  };
}

export interface TripPricingSummary {
  flightTotalCents: number;
  hotelTotalCents: number;
  activitiesTotalCents: number;
  taxesAndFeesCents: number;
  totalTripCents: number;
  depositOptions: {
    percentage: 25 | 50 | 100;
    label: string;
    chargeNowCents: number;
    remainingBalanceCents: number;
    paymentMode: 'deposit' | 'full';
  }[];
}
