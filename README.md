# Running Meridian Locally

This guide explains how to set up, configure, and run the multi-agent travel planner with Agent Swarm UI, interactive map/calendar, and Stripe Sandbox deposit checkout on your local laptop.

---

## Demo

![Meridian frontend: Travel Planner Chat on the left, Kyoto itinerary with flights and hotels on the right](demo/FrontUI.png)

The frontend UI: the **Travel Planner Chat** on the left and the generated itinerary (flights, Expedia/Agoda hotels, deposit checkout) on the right. The top navigation switches between the **Itinerary**, **Agent Swarm**, **Map & Calendar** and **Checkout** views.

---

## 1. Prerequisites

- **Node.js** `v20+` (recommended `v22+`) and **npm**
- A **Google Gemini API key** (`GEMINI_API_KEY`)
- A **Stripe Sandbox / Test account** (`STRIPE_PUBLIC_KEY` and `STRIPE_SECRET_KEY`)
- A **Google Maps Platform browser API key** (`VITE_GOOGLE_MAPS_API_KEY`) with the Maps JavaScript, Routes and Places APIs enabled. Without it, the app still runs, but the **Map & Calendar** tab shows "Google Maps API key is not configured" instead of the map.
- *(Optional)* **Stripe CLI** if you want to forward external Stripe webhook events directly to your local machine

---

## 2. Install Dependencies

From the project root directory:

```bash
npm install
```

---

## 3. Configure Environment Variables (`.env`)

Copy `.env.example` to `.env` in the project root:

```bash
cp .env.example .env
```

Edit `.env` and fill in your credentials (never commit `.env` to version control):

```env
GEMINI_API_KEY="your_gemini_api_key"
APP_URL="http://localhost:3000"

# Stripe Sandbox (Test Mode) credentials
STRIPE_PUBLIC_KEY="pk_test_your_publishable_key"
STRIPE_SECRET_KEY="sk_test_your_secret_key"
STRIPE_EMAIL="your_test_email@example.com"

# Optional: set this if forwarding webhooks with the Stripe CLI
STRIPE_WEBHOOK_SECRET=""

# Google Maps Platform browser API key (restrict to HTTP referrers such as
# http://localhost:3000/* and to the Maps JavaScript, Routes and Places APIs)
VITE_GOOGLE_MAPS_API_KEY="your_google_maps_browser_key"
```

**Important:** `.env` is read only when the server starts. After any change, stop `npm run dev` with **Ctrl+C** and start it again.

> **Note for India-registered Stripe accounts:** The checkout currently creates payments in `USD`. Under Indian RBI regulations, Stripe blocks `USD` / international cards on Indian **Individual** accounts (even in Test Mode). To test with `USD` and card `4242 4242 4242 4242`, use a Stripe Sandbox account registered in a supported region such as the **United States** or **Japan**, or switch your Indian test account to a registered business with export compliance enabled.

---

## 4. Run in Development Mode

Start the full-stack Express + Vite development server on port `3000`:

```bash
npm run dev
```

Open your browser at:

```text
http://localhost:3000
```

---

## 5. Run a Production Build Locally

To compile the frontend bundle and serve the production build via Express:

```bash
npm run build
NODE_ENV=production npm start
```

*(If your Node version requires `tsx` to execute `server.ts`, run `NODE_ENV=production npx tsx server.ts`.)*

---

## 6. Testing the App & Stripe Deposit Webhooks

1. **Plan or refine a trip via Chat**
   - Use the left-hand **Travel Planner Chat** to request a new destination or give natural-language feedback (for example, *"Switch to an Agoda hotel under $300/night"* or *"Make Day 3 more relaxed"*).
   - Switch to the **Agent Swarm** tab to inspect how the orchestrator and specialist subagents (Flights, Expedia/Agoda Hotels, Experiences & Geo, and Stripe Booking) execute.
2. **Explore Map & Calendar**
   - Open the **Map & Calendar** tab to filter routes by day and click any scheduled block to focus it on the map.
3. **Complete a Deposit Checkout**
   - Open the **Checkout** tab and choose **25% Booking Deposit**, **50% Booking Deposit**, or **Pay in Full (100%)**.
   - Pay with Stripe's sandbox test card: `4242 4242 4242 4242`, any future expiry (e.g., `12/29`), CVC `424`, ZIP `94107`.
   - Once Stripe confirms the payment, the server automatically verifies the live `PaymentIntent` and dispatches a signed `payment_intent.succeeded` event to `POST /api/stripe/webhook`, issuing booking confirmation references and updating the **Automated Stripe Webhook Endpoint** monitor.

### Optional: Forwarding Real Stripe CLI Webhooks Locally

If you want to receive live webhook deliveries directly from Stripe's servers instead of the built-in verified demo dispatch:

```bash
stripe login
stripe listen --forward-to http://localhost:3000/api/stripe/webhook
```

Copy the `whsec_...` signing secret printed by `stripe listen` into `STRIPE_WEBHOOK_SECRET` in `.env`, then restart `npm run dev`.

---

## 7. Useful Scripts

| Command           | Description                                                                   |
| :---------------- | :---------------------------------------------------------------------------- |
| `npm run dev`   | Starts the Express backend + Vite dev middleware on `http://localhost:3000` |
| `npm run build` | Builds the client application into `dist/`                                  |
| `npm run lint`  | Runs TypeScript type checking (`tsc --noEmit`)                              |
| `npm start`     | Starts `server.ts` directly                                                 |
