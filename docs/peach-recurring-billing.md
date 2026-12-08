# Peach recurring subscription billing

This workflow is implemented for PR #86. It is not enabled until the database migration and the Staging/Sandbox configuration below are applied and verified.

## Lifecycle

1. Registration requires an explicit recurring-payment consent checkbox. The server records the consent version, timestamp, IP address, user agent, selected amount in minor units and currency.
2. Peach validates the card and creates an off-session mandate using the recorded customer-acceptance details. No subscription fee is taken at registration.
3. A business is approved by an administrator. The existing approval workflow starts the 14-day trial at 00:00 South African time on the day after approval.
4. The scheduler sends reminders 7, 3 and 1 day before the trial ends. Unless the business owner has cancelled, it submits the first MIT charge using the saved mandate.
5. Successful charges keep the subscription active and set the next monthly or annual billing date.
6. Definite payment failures trigger up to three retries, scheduled 1, 3 and 7 days after the preceding failed attempt.
7. Cancellation disables automatic renewal immediately. The current trial or paid period runs to its scheduled end; then the 60-day restricted-access period begins. A debit already submitted to Peach before cancellation may still complete.
8. A payment failure also starts a 60-day restricted-access period. During that period the overview and guest check-in remain available, while room allocation, housekeeping, analytics, settings and guest-detail access are blocked. Food-restriction warning indicators remain visible without exposing restriction details.
9. At the end of 60 days, new guest check-ins are paused. The overview and existing records remain available; records are not deleted.

## Safety controls

- Existing businesses default to `auto_renew_enabled = false`. A saved card or historical card validation is not treated as consent to recurring charges.
- A payment attempt is inserted before the Peach request and has a unique deterministic idempotency key.
- A provider response with an unknown outcome is reconciled by payment ID where possible. It is not blindly retried.
- Webhook events are deduplicated by provider event ID and only update a subscription when their metadata matches a persisted Peach subscription-payment attempt for the same business.
- Unrelated successful Peach payments cannot activate a subscription.
- The webhook receiver fails closed unless a shared authentication token is configured (or a valid legacy HMAC signature is supplied).
- The scheduler rejects the live Peach endpoint outside Netlify's production context and rejects the Sandbox endpoint in production.

## Required environment configuration

Configure these values separately for Deploy Preview/Staging and Production. Never reuse the Sandbox profile or key in Production.

| Variable | Purpose |
| --- | --- |
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_SERVICE_KEY` | Server-side Supabase service key |
| `PEACH_ORCHESTRATION_BASE_URL` | Sandbox: `https://app.sandbox-next.peachpayments.com`; Production: `https://app.next.peachpayments.com` |
| `PEACH_ORCHESTRATION_API_KEY` | Secret Orchestration API key for that environment |
| `PEACH_PROFILE_ID` | Merchant profile ID for that environment |
| `PEACH_WEBHOOK_AUTH_TOKEN` | Long random shared secret configured as the `x-fastcheckin-webhook-token` header in the Peach webhook dashboard |
| `RESEND_API_KEY` | Transactional email delivery |

The Peach webhook URL is `https://<deployed-host>/.netlify/functions/peach-webhook`. Configure the shared header token in the Peach merchant dashboard; do not place the token in source control or a URL.

## Database and test steps

1. Review and apply `supabase/migrations/20261208133152_recurring_billing_consent_cancellation_idempotency.sql` to the Staging Supabase project only.
2. Set the Staging/Deploy Preview variables to the Peach Sandbox profile and key, and configure the webhook token.
3. Run `npm run test:peach-billing`.
4. Verify a zero-value card mandate, successful MIT, definite failure/retry, cancellation, webhook idempotency, and ambiguous-payment reconciliation using Sandbox only.
5. Do not enable the live scheduler or Production webhook until the Staging lifecycle has passed and the user has explicitly approved Production activation.

Netlify scheduled functions run on published deploys, not Deploy Previews. The subscription lifecycle is scheduled hourly; webhook processing runs every five minutes. Use the local focused test suite for Preview validation rather than assuming the scheduler runs on a Deploy Preview.
