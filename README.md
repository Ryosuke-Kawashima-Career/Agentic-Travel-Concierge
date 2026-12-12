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

| Command                  | Description                                                                      |
| :----------------------- | :------------------------------------------------------------------------------- |
| `npm run dev`          | Starts the Express backend + Vite dev middleware on `http://localhost:3000`    |
| `npm run build`        | Builds the client application into `dist/`                                     |
| `npm run lint`         | Runs TypeScript type checking (`tsc --noEmit`)                                 |
| `npm start`            | Starts `server.ts` directly                                                    |
| `npm run build:server` | Bundles `server.ts` into `server.js` with esbuild (used by the Docker image) |

---

## 8. Deploy to Google Cloud Run

The app runs on Cloud Run as a **single container**. One Express process serves both the built React frontend (`dist/`) and the `/api/*` routes, on the port Cloud Run provides in `$PORT`.

### 8.1 Files used for deployment

| File                | Purpose                                                                                                                                                                                                                                  |
| :------------------ | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Dockerfile`      | Two-stage build. Stage 1 runs `npm run build` (frontend → `dist/`) and `npm run build:server` (bundles `server.ts` → `server.js` with esbuild). Stage 2 installs production dependencies only and starts `node server.js`. |
| `.dockerignore`   | Keeps `.env`, `node_modules`, `.git`, `demo/` and other local files out of the image.                                                                                                                                            |
| `cloudbuild.yaml` | Builds the image on Cloud Build and passes `VITE_GOOGLE_MAPS_API_KEY` as a Docker build argument.                                                                                                                                      |
| `deploy.ps1`      | Runs the whole deployment in one command (see 8.3). Safe to re-run.                                                                                                                                                                      |

**How configuration reaches the app**

| Value                                                                | Where it goes                                              | Why                                                                                                                      |
| :------------------------------------------------------------------- | :--------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------- |
| `GEMINI_API_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Secret Manager, mounted as env vars with `--set-secrets` | Server-only secrets; never stored in the image or shown in the console.                                                  |
| `STRIPE_PUBLIC_KEY`, `STRIPE_EMAIL`                              | Plain Cloud Run env vars                                   | Not secret.                                                                                                              |
| `VITE_GOOGLE_MAPS_API_KEY`                                         | Docker **build** argument                            | Vite inlines `VITE_*` values into the frontend bundle at build time. Setting it on Cloud Run at runtime has no effect. |
| `APP_URL`                                                          | Plain env var, set after the first deploy                  | Must be the public `https://…run.app` URL (used for the Stripe webhook URL).                                          |
| `PORT`, `NODE_ENV`                                               | Set by Cloud Run / the Dockerfile                          | The server listens on `$PORT` and serves `dist/` when `NODE_ENV=production`.                                       |

### 8.2 One-time setup

1. Install the [Google Cloud CLI](https://cloud.google.com/sdk/docs/install) and log in:

   ```powershell
   gcloud auth login
   ```
2. Pick (or create) a Google Cloud project with **billing enabled**, and make it the default:

   ```powershell
   gcloud config set project <PROJECT_ID>
   ```
3. Fill in `.env` as described in [section 3](#3-configure-environment-variables-env). The deploy reads every key from it.

### 8.3 Deploy with one command (recommended)

From the project root in PowerShell:

```powershell
./deploy.ps1 -ProjectId <PROJECT_ID>
```

Optional parameters: `-Region` (default `asia-northeast1`), `-Service` (default `meridian`), `-Repository` (default `meridian`), `-EnvFile` (default `.env`).

The script:

1. Enables the Cloud Run, Cloud Build, Artifact Registry and Secret Manager APIs.
2. Creates the Artifact Registry Docker repository if it is missing.
3. Copies `GEMINI_API_KEY`, `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` from `.env` into Secret Manager (a new version is added only when a value changed; empty values are skipped) and lets the Cloud Run service account read them.
4. Builds the image with Cloud Build (about 1–2 minutes), tagged with a timestamp.
5. Deploys the Cloud Run service with one always-on instance, 1 GiB memory and public access.
6. Sets `APP_URL` to the service URL and prints it.

A full run takes about 5 minutes. The last line prints the URL, e.g. `Deployed: https://meridian-xxxxxxxxxx-an.a.run.app`.

### 8.4 Deploy manually (step by step)

Use these if you prefer to run each step yourself. Replace `<PROJECT_ID>`; all commands run from the project root in PowerShell.

1. Enable the APIs and create the image repository:

   ```powershell
   gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com
   ```

   ```powershell
   gcloud artifacts repositories create meridian --repository-format=docker --location=asia-northeast1
   ```
2. Load `.env` into the current PowerShell session:

   ```powershell
   Get-Content .env | ForEach-Object { if ($_ -match '^\s*([A-Za-z_]\w*)\s*=\s*(.*)$') { Set-Item "env:$($Matches[1])" $Matches[2].Trim().Trim('"').Trim("'") } }
   ```
3. Copy the secret keys into Secret Manager (first time, and whenever a key changes). Skip any key that is empty in `.env`:

   ```powershell
   foreach ($name in 'GEMINI_API_KEY','STRIPE_SECRET_KEY','STRIPE_WEBHOOK_SECRET') {
     $tmp = New-TemporaryFile
     [IO.File]::WriteAllText($tmp.FullName, (Get-Item "env:$name").Value)
     gcloud secrets describe $name *> $null
     if ($LASTEXITCODE -ne 0) { gcloud secrets create $name --replication-policy automatic --data-file $tmp.FullName }
     else { gcloud secrets versions add $name --data-file $tmp.FullName }
     Remove-Item $tmp
   }
   ```
4. Let the Cloud Run service account read the secrets (once):

   ```powershell
   $sa = "$(gcloud projects describe <PROJECT_ID> --format 'value(projectNumber)')-compute@developer.gserviceaccount.com"; foreach ($name in 'GEMINI_API_KEY','STRIPE_SECRET_KEY','STRIPE_WEBHOOK_SECRET') { gcloud secrets add-iam-policy-binding $name --member "serviceAccount:$sa" --role roles/secretmanager.secretAccessor }
   ```
5. Build the image with the Maps key baked in:

   ```powershell
   gcloud builds submit --config cloudbuild.yaml --substitutions "_IMAGE=asia-northeast1-docker.pkg.dev/<PROJECT_ID>/meridian/meridian:latest,_MAPS_KEY=$env:VITE_GOOGLE_MAPS_API_KEY" .
   ```
6. Deploy:

   ```powershell
   gcloud run deploy meridian --image asia-northeast1-docker.pkg.dev/<PROJECT_ID>/meridian/meridian:latest --region asia-northeast1 --allow-unauthenticated --max-instances 1 --min-instances 1 --memory 1Gi --set-secrets "GEMINI_API_KEY=GEMINI_API_KEY:latest,STRIPE_SECRET_KEY=STRIPE_SECRET_KEY:latest,STRIPE_WEBHOOK_SECRET=STRIPE_WEBHOOK_SECRET:latest" --set-env-vars "STRIPE_PUBLIC_KEY=$env:STRIPE_PUBLIC_KEY,STRIPE_EMAIL=$env:STRIPE_EMAIL"
   ```
7. Point `APP_URL` at the deployed URL:

   ```powershell
   gcloud run services update meridian --region asia-northeast1 --update-env-vars "APP_URL=$(gcloud run services describe meridian --region asia-northeast1 --format 'value(status.url)')"
   ```



### 8.5 After the first deploy

1. **Google Maps key:** in Google Cloud console → *APIs & Services → Credentials*, open the browser key and add the service URLs to its **HTTP referrer** restrictions. Cloud Run gives each service two URLs and both work, so add both (find them with `gcloud run services describe meridian --region asia-northeast1`):

   - `https://meridian-<PROJECT_NUMBER>.asia-northeast1.run.app/*`
   - `https://meridian-<hash>-an.a.run.app/*`

   Without this, the **Map & Calendar** tab cannot load the map.
2. *(Optional)* **Stripe webhook:** in the Stripe Dashboard (test mode), add an endpoint `https://<service-url>/api/stripe/webhook` for `payment_intent.succeeded`, put its signing secret in `.env` as `STRIPE_WEBHOOK_SECRET`, and re-run `./deploy.ps1`. The app's built-in verified webhook dispatch works without this.

### 8.6 Verify the deployment

```powershell
$u = gcloud run services describe meridian --region asia-northeast1 --format 'value(status.url)'
(Invoke-WebRequest "$u/api/plan" -UseBasicParsing).StatusCode
Invoke-RestMethod "$u/api/stripe/config" | Select-Object configured, mode
```

Expect `200`, `configured: True` and `mode: sandbox`. Then open the URL in a browser and check:

- The **Travel Planner Chat** answers (Gemini key works).
- The **Map & Calendar** tab shows the map (Maps key and referrers are correct).
- A **Checkout** with test card `4242 4242 4242 4242` succeeds and shows booking references.

### 8.7 Redeploy after code or `.env` changes

Re-run the same command. It builds a new image, adds new secret versions only for changed keys, and rolls out a new revision:

```powershell
./deploy.ps1 -ProjectId <PROJECT_ID>
```

If you change only `VITE_GOOGLE_MAPS_API_KEY`, a rebuild is still required because the key is baked into the frontend.

### 8.8 Logs and troubleshooting

```powershell
gcloud run services logs read meridian --region asia-northeast1 --limit 100
```

| Symptom                                                    | Likely cause / fix                                                                      |
| :--------------------------------------------------------- | :-------------------------------------------------------------------------------------- |
| Map tab says the API key is not configured                 | `VITE_GOOGLE_MAPS_API_KEY` was empty at build time. Fill it in `.env` and redeploy. |
| Map shows a referrer / `RefererNotAllowedMapError` error | Add both `run.app` URLs to the key's referrer restrictions (8.5).                     |
| Chat returns errors                                        | Check `GEMINI_API_KEY` in `.env`, redeploy, and read the logs.                      |
| Deploy fails with a Secret Manager permission error        | Re-run step 4 of 8.4, or re-run `./deploy.ps1`.                                       |
| `gcloud builds submit` fails with a billing error        | Enable billing on the project.                                                          |
| Trips or payments disappear                                | Expected after a new deploy or restart; state is in memory.                             |

### 8.9 Cost and clean-up

One instance is kept running all the time (`--min-instances 1`), so it is **billed even when idle**. When the demo is over, delete the service:

```powershell
gcloud run services delete meridian --region asia-northeast1
```

To remove everything else as well:

```powershell
gcloud artifacts repositories delete meridian --location asia-northeast1
```

```powershell
foreach ($name in 'GEMINI_API_KEY','STRIPE_SECRET_KEY','STRIPE_WEBHOOK_SECRET') { gcloud secrets delete $name --quiet }
```

### 8.10 Test the container locally (optional)

Requires Docker Desktop running:

```powershell
docker build --build-arg VITE_GOOGLE_MAPS_API_KEY=<key> -t meridian .
docker run --rm -p 8080:8080 -e PORT=8080 --env-file .env meridian
```

Then open `http://localhost:8080`. *(Docker's `--env-file` keeps quotes literally, so remove the `"…"` quotes around values in `.env` before using it here.)*
