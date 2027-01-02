# PR #86 — Staging database migration rollout

**Read-only staging inspection:** 11 December 2026  
**Project:** FastCheckIn staging Supabase project  
**Important:** No migration was applied during this audit. This document is a rollout plan, not an instruction to run a blanket `supabase db push`.

## What the staging database currently reports

The migration history includes:

- `20261104115616` — `registration_review_workflow`
- `20261105072754` — `registration_email_audit`

The PR branch contains corresponding migration files named:

- `20261104100000_registration_review_workflow.sql`
- `20261104190000_registration_email_audit.sql`

Those version IDs do not match the versions recorded in Staging. The inspected schema does contain `registration_application_tokens` and its email-audit columns, so the corresponding schema work appears to have been applied under the recorded versions. Do not apply the branch files as new migrations or alter migration history until the deployed SQL is compared and the discrepancy is reconciled deliberately.

The following migrations are not present in the inspected Staging migration history, and their associated schema was absent at inspection time:

1. `20261124120000_applicant_dashboard_access.sql`
   - Creates the private `business_account_setup_tokens` table.
   - Adds the atomic one-time password setup RPC.
   - Adds `businesses.registration_confirmation_sent_at`.
2. `20261208133152_recurring_billing_consent_cancellation_idempotency.sql`
   - Adds recurring-consent and cancellation fields to `businesses`.
   - Adds idempotency/retry fields to `subscription_payment_attempts`.
   - Adds retry-processing fields to `peach_webhook_events`.
   - Preserves existing customers' original 30-day recovery deadlines; it does not extend them.
3. `20261211120000_registration_consent_and_setup_token_rotation.sql`
   - Creates append-only `registration_consent_records`.
   - Adds the transactional `issue_business_account_setup_token` RPC, which invalidates prior unused tokens and inserts the replacement under a per-business row lock.
   - Adds `approve_business_if_review_clear` and a review-request insert trigger. Both approval and new review requests serialize on the business row, preventing approval from racing a newly opened information request.
4. `20270101120000_registration_confirmation_email_idempotency.sql`
   - Adds an atomic claim for the single post-validation application-confirmation email, preventing concurrent Peach return/poll requests from sending duplicates.
   - The claim is released for confirmed pre-send/provider rejection failures. Ambiguous network outcomes remain locked for manual reconciliation rather than risking a duplicate send.

## Safe rollout sequence

1. Take and verify a Staging backup/snapshot.
2. Compare the deployed SQL for `20261104115616` and `20261105072754` with the two corresponding PR migration files. Reconcile the version mismatch using the actual recorded migration history; do not fabricate a version or blindly edit timestamps.
3. Confirm that the schema objects created by the first two registration migrations match the PR's expectations, including review-request tables, private document storage configuration, and registration-token email audit columns.
4. Apply and verify `20261124120000_applicant_dashboard_access.sql`.
5. Apply and verify `20261208133152_recurring_billing_consent_cancellation_idempotency.sql`.
6. Apply and verify `20261211120000_registration_consent_and_setup_token_rotation.sql`.
7. Apply and verify `20270101120000_registration_confirmation_email_idempotency.sql`.
8. Run the registration, password setup, approval, Peach sandbox, recurring webhook, retry, cancellation, and trial lifecycle tests against Staging. Do not use Production Peach credentials for this validation.

Do not apply these migrations to Production until Staging verification is complete and Production rollout is separately approved.

## Unresolved recovery-period wording discrepancy

The initial recovery policy is **30 days**, aligned with PR #84. PR #86 code, tests, migration comments, and customer-facing wording must preserve that period. The migration must not extend existing customers' recovery deadlines. A possible 60-day extension is a future conversion experiment and must be implemented only after reviewing recovery and conversion data; it is not part of this rollout.

## Application/database contract

- `registration_consent_records` is server-write-only through the service role. It records both agreement/waiver acceptance and recurring-billing consent from the single required registration checkbox, with server timestamp, IP, user agent, plan, billing cycle, server-calculated amount/currency, consent version, and the accepted terms snapshot/hash.
- The consent table grants the service role only SELECT and INSERT; application code cannot update, delete, or truncate consent evidence.
- Enterprise is currently enquiry-only through the secure availability enquiry form. It does not create a pending business application or recurring-billing consent record, and it never enters Peach card validation. A future fixed-price Enterprise registration flow must obtain fresh, explicit recurring-billing consent and a validated mandate before approval.
- Setup-token issuance uses `issue_business_account_setup_token`; password setup continues to consume the token atomically through `set_business_password_with_application_token`.
- Administrator approval uses `approve_business_if_review_clear`; a trigger locks and validates the pending business row before a new applicant review request can be inserted.
- Registration card-validation, applicant review, and password-setup flows carry bearer tokens in URL fragments where applicable. The frontend strips the token from the address bar and sends it to the relevant function in a POST body.
- Starter, Growth, Pro and Business applicants are taken directly from registration to Peach card validation. Enterprise applicants are directed to the availability enquiry form and do not create an application. No separate card-validation request email is sent; the only registration email is the branded application confirmation after Peach verifies the card.
- A business owner may disable recurring billing while an application is pending. Such an application cannot be approved until fresh billing consent and card validation are recorded; the cancellation is enforced both in the approval handler and the atomic approval RPC.
