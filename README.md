# Project Market

**Tagline:** Custom PDFs. Made to order.

Project Market is a full-stack digital marketplace for manual, bespoke PDF creation and fulfilment in INR (₹). Customers browse services, submit custom project specifications and reference attachments, pay online via Razorpay, and receive their final PDF strictly after an administrator manually prepares, uploads, previews, and explicitly approves the deliverable.

## Architecture Overview

- **Frontend:** React 19, Vite, Tailwind CSS v4, Lucide icons (`src/`).
- **Backend:** Express + TypeScript (`server/app.ts`, `server.ts`, `api/index.ts`, `server/routes/*`).
- **Database:** SQLite (`data/project_market.db` locally, `/tmp/project-market-data/project_market.db` on Vercel serverless) via Node 22's built-in `node:sqlite` (`DatabaseSync`), with SQL migrations (`server/migrations/`).
- **Private Storage:** Confined local private directories (`storage_private/` locally, `/tmp/project-market-storage/` on Vercel), never exposed statically.
- **Payments:** Razorpay INR checkout (`server/razorpay.ts`, `server/routes/paymentRoutes.ts`) with server-side order creation, HMAC-SHA256 payment signature verification, and idempotent webhook processing (`/api/webhooks/razorpay`).

## Database Models

Implemented in `server/migrations/001_initial_schema.sql` through `008_eligibility_approval_flow.sql`:
`users`, `customer_profiles`, `auth_sessions`, `categories`, `products`, `orders`, `order_requirements`, `customer_attachments`, `payments`, `webhook_events`, `order_status_history`, `digital_assets`, `asset_versions`, `deliveries`, `download_logs`, and `support_tickets`.

## Environment Variables

Copy `.env.example` to `.env` locally or configure these in Vercel Project Settings -> Environment Variables:

- `SESSION_SECRET`: Random 32+ character HMAC signing secret for CSRF tokens and download tickets (**required** for Vercel serverless deployments).
- `APP_URL` *(optional)*: Public HTTPS deployment URL (e.g. `https://your-project.vercel.app`).
- `RAZORPAY_KEY_ID`: Razorpay Key ID (`rzp_test_...` or `rzp_live_...`).
- `RAZORPAY_KEY_SECRET`: Razorpay Key Secret (server-only, never exposed to client).
- `RAZORPAY_WEBHOOK_SECRET`: Razorpay Webhook Secret for `X-Razorpay-Signature` verification.
- `ADMIN_PASSCODE` *(optional)*: Pre-provisions the Storefront Owner administrator account (`ADMIN_PASSCODE` paired with `server/ownerPolicy.ts`). If omitted, visit `/admin` on first run to claim the single Storefront Owner account.

> **Test Mode:** When `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` are unset, checkout operates in Razorpay Test Sandbox Mode while still executing full server-side HMAC-SHA256 signature verification.

## Deploying to Vercel

1. Push the repository to GitHub/GitLab/Bitbucket and import it into Vercel (or deploy with `vercel --prod`).
2. `vercel.json` automatically runs `npm run build` (`vite build` -> `dist/`), serves the SPA from `dist/`, and routes `/api/*` to `api/index.ts` (Node 22.x with `server/migrations/**` bundled).
3. Add `SESSION_SECRET` (and your Razorpay secrets + `ADMIN_PASSCODE`) in Vercel Environment Variables.
4. Add your deployed Vercel domain (`your-project.vercel.app`) to **Firebase Console -> Authentication -> Settings -> Authorized domains** so Google Sign-In works on the live domain.
5. Note that Vercel Serverless storage in `/tmp` is ephemeral across cold starts; real-time order tracking and notifications remain synced via Firebase Firestore when signed in.

## Commands

```bash
npm run dev      # Start Express + Vite dev server on port 3000
npm run test     # Run unit tests
npm run lint     # TypeScript type-check (tsc --noEmit)
npm run build    # Production Vite build (dist/)
npm run start    # Start production server
```
