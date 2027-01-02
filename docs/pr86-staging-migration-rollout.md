# PR #86 — Staging database migration status

**Last verified:** 2 January 2027  
**Project:** FastCheckIn-Staging (tvduhoqjrntdvbnggehz)  
**Environment:** Staging only. Production has not been changed.

## Current Staging migration history

Read-only inspection of the Staging migration history on 2 January 2027 found the following relevant applied migrations:

| Staging version | Recorded migration name | Corresponding PR #86 migration |
|---|---|---|
| 20261129082213 | applicant_dashboard_access_pr86 | 20261124120000_applicant_dashboard_access.sql |
| 20261129082317 | registration_review_workflow_pr86 | 20261104100000_registration_review_workflow.sql |
| 20261129082320 | registration_email_audit_pr86 | 20261104190000_registration_email_audit.sql |
| 20261208133152 | recurring_billing_consent_cancellation_idempotency | Exact version match |
| 20261230081646 | registration_consent_and_setup_token_rotation | 20261211120000_registration_consent_and_setup_token_rotation.sql |
| 20270101115807 | registration_confirmation_email_idempotency | 20270101120000_registration_confirmation_email_idempotency.sql |
| 20270102053622 | approval_requires_active_billing_consent | 20270102053622_approval_requires_active_billing_consent.sql |

The Staging schema contains the expected applicant setup-token and consent tables, and the required recurring-billing/cancellation columns. The older branch migration filenames do not all match the versions recorded by Staging. Do not reapply those older migrations or repair their history by guessing; their schema changes are already present under the versions above.

## Latest incremental migration applied

The Staging approval RPC originally rechecked pending status, Peach card validation and outstanding applicant review requests, but did not recheck whether recurring billing had been cancelled after card validation.

The new migration 20270102053622_approval_requires_active_billing_consent.sql updates approve_business_if_review_clear to reject approval when either:

- auto_renew_enabled is not true; or
- subscription_cancelled_at is populated.

It raises RECURRING_CONSENT_CANCELLED. The SuperAdmin approval handler performs the same pre-check and maps the RPC error to HTTP 409. The database check remains authoritative and is performed while the business row is locked, so a cancellation cannot race approval.

**Staging verification:** two temporary pending business rows were tested. A row with a verified mandate but cancelled recurring billing was rejected with RECURRING_CONSENT_CANCELLED. A second row with an active mandate and recurring consent was approved and entered trial as expected. Both temporary rows were removed; a follow-up count confirmed zero test rows remain. No existing business records were modified.

## Application and billing behaviour

- Starter, Growth, Pro and Business applicants proceed to Peach card validation after registration.
- Enterprise is enquiry-only through the secure availability enquiry form. It does not create a pending business application, recurring-billing consent record or Peach card intent.
- A business owner may disable recurring billing while an application is pending.
- A pending application whose recurring billing has been cancelled cannot be approved until fresh billing consent and card validation are recorded.
- The approval handler and the atomic approval RPC both enforce this rule.
- Cancellation disables automatic renewal; a payment already submitted to Peach may still complete.
- The 30-day restricted-access recovery policy remains unchanged.

## Remaining Staging validation

The following work is still required before PR #86 can be considered ready to merge:

1. Complete a full Peach Sandbox end-to-end registration using only sandbox credentials.
2. Verify the single post-validation confirmation email, its HTML A4 poster attachment and one-time password-setup link.
3. Verify applicant sign-in while pending, SuperAdmin review requests, applicant responses, and approval.
4. Verify trial start/end dates and the recurring-billing lifecycle, including cancellation and webhook retries.
5. Test the actual business-dashboard QR poster download in the browser and print it at A4 / 100% scale.
6. Test the confirmation email and HTML attachment in Gmail, Outlook and a mobile mail client.

Do not configure live Peach credentials on Deploy Preview or Staging. Do not apply migrations to Production or deploy to Production as part of this work.

## Migration safety notes

- The Staging migrations listed above are already applied. Do not re-run them.
- The incremental approval guard migration is additive and only replaces the existing approval RPC; it does not alter or delete business data.
- No Staging or Production migration history should be manually repaired unless a separate comparison proves a specific version mismatch needs correction.
- Production remains untouched.
