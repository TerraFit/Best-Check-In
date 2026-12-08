import crypto from 'node:crypto';
import { Resend } from 'resend';
import { getPlanPricing, normalizePlanId } from './lib/packages.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const GRACE_DAYS = 60;
const MAX_ATTEMPTS = 4;
const RETRY_DELAY_DAYS = [1, 3, 7];
const FROM = 'FastCheckIn <billing@fastcheckin.co.za>';
const BASE_URL = 'https://fastcheckin.co.za';

const json = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body),
});

function supabaseConfig() {
  const url = process.env.SUPABASE_URL?.replace(/\/$/, '');
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) throw new Error('Supabase server configuration is missing');
  return { url, key };
}

function peachConfig() {
  const apiKey = process.env.PEACH_ORCHESTRATION_API_KEY;
  const profileId = process.env.PEACH_PROFILE_ID;
  const baseUrl = process.env.PEACH_ORCHESTRATION_BASE_URL?.replace(/\/$/, '');
  if (!apiKey || !profileId || !baseUrl) throw new Error('Peach subscription billing is not configured');
  const parsed = new URL(baseUrl);
  if (parsed.protocol !== 'https:' || parsed.pathname !== '/' || parsed.search || parsed.hash ||
      !['app.sandbox-next.peachpayments.com', 'app.next.peachpayments.com'].includes(parsed.hostname)) {
    throw new Error('Invalid Peach Orchestration base URL');
  }
  if (process.env.CONTEXT !== 'production' && parsed.hostname !== 'app.sandbox-next.peachpayments.com') {
    throw new Error('Non-production subscription billing must use the Peach sandbox');
  }
  if (process.env.CONTEXT === 'production' && parsed.hostname !== 'app.next.peachpayments.com') {
    throw new Error('Production subscription billing must use the Peach live environment');
  }
  return { apiKey, profileId, baseUrl };
}

async function supabase(path, options = {}) {
  const { url, key } = supabaseConfig();
  const response = await fetch(`${url}/rest/v1/${path}`, {
    ...options,
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 300);
    throw new Error(`Supabase ${options.method || 'GET'} ${path} failed (${response.status}): ${detail}`);
  }
  return response;
}

async function rows(path) {
  return (await supabase(path)).json();
}

async function patchBusiness(id, patch) {
  await supabase(`businesses?id=eq.${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ ...patch, updated_at: new Date().toISOString() }),
  });
}

function asDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function addDays(value, days) {
  return new Date(new Date(value).getTime() + days * DAY_MS).toISOString();
}

function nextPeriodDate(from, cycle) {
  const date = new Date(from);
  if (['annual', 'yearly'].includes(String(cycle || '').toLowerCase())) date.setUTCFullYear(date.getUTCFullYear() + 1);
  else date.setUTCMonth(date.getUTCMonth() + 1);
  return date.toISOString();
}

function idempotencyKey(businessId, periodStart, attemptNumber) {
  return crypto.createHash('sha256')
    .update(`fastcheckin|peach|subscription|${businessId}|${periodStart}|${attemptNumber}`)
    .digest('hex');
}

function connectorReference(key) {
  return `fci_${key.slice(0, 12)}`;
}

async function sendOnce(business, eventKey, subject, html) {
  if (!business.email || !process.env.RESEND_API_KEY) return false;
  const inserted = await supabase('subscription_email_events', {
    method: 'POST',
    headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
    body: JSON.stringify([{ business_id: business.id, event_key: eventKey, recipient: business.email }]),
  });
  const saved = await inserted.json().catch(() => []);
  if (!Array.isArray(saved) || saved.length === 0) return false;
  try {
    const resend = new Resend(process.env.RESEND_API_KEY);
    const result = await resend.emails.send({ from: FROM, to: [business.email], subject, html });
    if (result?.error) throw new Error(result.error.message || 'Email send failed');
    return true;
  } catch (error) {
    console.error('[subscription-lifecycle] Email send failed:', error?.message || error);
    return false;
  }
}

function billingEmail(business, title, message) {
  const safeName = String(business.trading_name || 'your business').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  return `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#263238"><div style="max-width:600px;margin:auto;padding:28px"><h1>FastCheckIn</h1><h2>${title}</h2><p>Hello ${safeName},</p><p>${message}</p><p><a href="${BASE_URL}/business/billing">Manage your subscription</a></p><p>You can cancel future automatic charges at any time from Billing settings.</p></div></body></html>`;
}

async function beginRestrictedPeriod(business, now, reason) {
  const restrictedAt = business.payment_restricted_at || now.toISOString();
  const graceEnd = addDays(restrictedAt, GRACE_DAYS);
  await patchBusiness(business.id, {
    subscription_status: 'checkin_only',
    payment_status: reason === 'cancelled' ? 'cancelled' : reason === 'consent_required' ? 'pending' : 'failed',
    payment_restricted_at: restrictedAt,
    payment_grace_ends_at: graceEnd,
    payment_last_error: reason === 'cancelled' ? 'Subscription cancelled; automatic renewal disabled' : (business.payment_last_error || 'Payment requires attention'),
  });
  await sendOnce(
    business,
    `restricted-start:${restrictedAt}`,
    reason === 'cancelled' ? 'Your FastCheckIn subscription has been cancelled' : reason === 'consent_required' ? 'FastCheckIn billing authorisation is required' : 'Your FastCheckIn payment needs attention',
    billingEmail(
      business,
      reason === 'cancelled' ? 'Subscription cancelled' : reason === 'consent_required' ? 'Billing authorisation required' : 'Payment needs attention',
      `${reason === 'cancelled' ? 'Automatic renewal has been cancelled.' : reason === 'consent_required' ? 'We do not have recorded permission to charge your saved card automatically, so no subscription debit has been submitted.' : 'We could not complete the subscription payment.'} Your overview and guest check-in will remain available for 60 days, until ${new Date(graceEnd).toLocaleDateString('en-ZA')}. Other operational features are restricted during this period. At the end of the 60 days, new guest check-ins will also be paused. Your records will be retained.`
    ),
  );
  return { action: 'checkin_only', graceEndsAt: graceEnd };
}

async function latestAttempts(businessId, periodStart) {
  return rows(
    `subscription_payment_attempts?business_id=eq.${encodeURIComponent(businessId)}&billing_period_start=eq.${encodeURIComponent(periodStart)}&select=id,status,provider_payment_id,attempt_number,idempotency_key,request_started_at,next_retry_at,provider_status&order=attempt_number.desc&limit=10`
  );
}

async function updateAttempt(id, patch, expectedStatus = null) {
  const statusFilter = Array.isArray(expectedStatus)
    ? `&status=in.(${expectedStatus.map(encodeURIComponent).join(',')})`
    : expectedStatus
      ? `&status=eq.${encodeURIComponent(expectedStatus)}`
      : '';
  const response = await supabase(`subscription_payment_attempts?id=eq.${encodeURIComponent(id)}${statusFilter}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ ...patch, updated_at: new Date().toISOString() }),
  });
  return response.json().catch(() => []);
}

async function createAttempt(business, periodStart, attemptNumber, amountMinor, currency, key) {
  const response = await supabase('subscription_payment_attempts', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify([{
      business_id: business.id,
      billing_period_start: periodStart,
      amount: amountMinor,
      currency,
      provider: 'peach',
      status: 'processing',
      attempt_number: attemptNumber,
      idempotency_key: key,
      request_started_at: new Date().toISOString(),
    }]),
  });
  const created = await response.json().catch(() => []);
  if (!Array.isArray(created) || created.length !== 1) throw new Error('Could not persist the billing attempt before contacting Peach');
  return created[0];
}

async function createPeachCharge(business, attempt, amountMinor, currency, periodStart) {
  const { apiKey, profileId, baseUrl } = peachConfig();
  const response = await fetch(`${baseUrl}/api/payments`, {
    method: 'POST',
    headers: { 'api-key': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      profile_id: profileId,
      amount: amountMinor,
      currency,
      customer_id: business.payment_customer_id,
      confirm: true,
      capture_method: 'automatic',
      off_session: true,
      recurring_details: { mandate_id: business.payment_mandate_id },
      mit_category: 'recurring',
      connector_request_reference_id: connectorReference(attempt.idempotency_key),
      description: `FastCheckIn ${normalizePlanId(business.current_plan)} subscription`,
      metadata: {
        purpose: 'fastcheckin_subscription_recurring_charge',
        business_id: business.id,
        payment_attempt_id: attempt.id,
        billing_period_start: periodStart,
        attempt_number: attempt.attempt_number,
      },
    }),
  });

  const data = await response.json().catch(() => ({}));
  const status = String(data.status || data.payment_status || '').toLowerCase();
  const paymentId = data.id || data.payment_id || null;
  if (response.ok && status === 'succeeded' && paymentId) {
    return { outcome: 'succeeded', paymentId, providerStatus: status };
  }
  if (response.ok && ['processing', 'requires_customer_action', 'requires_action', 'pending'].includes(status)) {
    return { outcome: 'unknown', paymentId, providerStatus: status, message: 'Peach is still processing the payment' };
  }
  if (response.ok && ['failed', 'cancelled', 'canceled'].includes(status)) {
    return { outcome: 'failed', paymentId, providerStatus: status, code: data.error_code || 'PEACH_DECLINED', message: data.error_message || 'Peach declined the recurring payment' };
  }
  if (!response.ok && response.status >= 400 && response.status < 500 && data.status === 'failed') {
    return { outcome: 'failed', paymentId, providerStatus: status || 'failed', code: data.error_code || `HTTP_${response.status}`, message: data.error_message || 'Peach rejected the recurring payment' };
  }
  // A timeout, 5xx or unclassified response is ambiguous. Never blindly retry it.
  return { outcome: 'unknown', paymentId, providerStatus: status || `HTTP_${response.status}`, code: data.error_code || null, message: data.error_message || 'Peach response was inconclusive; reconciliation is required' };
}

async function reconcileExistingAttempt(business, attempt, periodStart, now) {
  if (!attempt.provider_payment_id) {
    return { action: 'reconciliation_required', attempt: attempt.attempt_number, reason: 'provider_payment_id_missing' };
  }

  try {
    const { apiKey, baseUrl } = peachConfig();
    const response = await fetch(`${baseUrl}/api/payments/${encodeURIComponent(attempt.provider_payment_id)}?force_sync=true`, {
      headers: { 'api-key': apiKey, Accept: 'application/json' }
    });
    const payment = await response.json().catch(() => ({}));
    if (!response.ok) return { action: 'reconciliation_required', attempt: attempt.attempt_number };
    const status = String(payment.status || payment.payment_status || '').toLowerCase();

    if (status === 'succeeded') {
      const nextDue = nextPeriodDate(periodStart, business.billing_cycle);
      const updatedAttempt = await updateAttempt(attempt.id, {
        status: 'succeeded',
        provider_status: status,
        completed_at: now.toISOString(),
        next_retry_at: null,
        error_code: null,
        error_message: null,
      }, attempt.status);
      if (!Array.isArray(updatedAttempt) || updatedAttempt.length !== 1) return { action: 'attempt_already_processed' };
      await patchBusiness(business.id, {
        subscription_status: 'active',
        payment_status: 'paid',
        payment_failure_count: 0,
        payment_last_error: null,
        payment_grace_ends_at: null,
        payment_restricted_at: null,
        payment_due_date: nextDue,
        next_billing_date: nextDue,
        last_payment_date: now.toISOString(),
        trial_end: null,
      });
      return { action: 'reconciled_success', paymentId: attempt.provider_payment_id };
    }

    if (['failed', 'cancelled', 'canceled'].includes(status)) {
      const retryDelay = RETRY_DELAY_DAYS[Number(attempt.attempt_number) - 1];
      const nextRetryAt = Number(attempt.attempt_number) < MAX_ATTEMPTS ? addDays(now, retryDelay) : null;
      const message = String(payment.error_message || 'Peach confirmed that the recurring payment failed').slice(0, 500);
      const updatedAttempt = await updateAttempt(attempt.id, {
        status: 'failed',
        provider_status: status,
        completed_at: now.toISOString(),
        next_retry_at: nextRetryAt,
        error_code: payment.error_code || 'PEACH_PAYMENT_FAILED',
        error_message: message,
      }, attempt.status);
      if (!Array.isArray(updatedAttempt) || updatedAttempt.length !== 1) return { action: 'attempt_already_processed' };
      const restrictedAt = business.payment_restricted_at || now.toISOString();
      const graceEndsAt = addDays(restrictedAt, GRACE_DAYS);
      await patchBusiness(business.id, {
        subscription_status: 'checkin_only',
        payment_status: 'failed',
        payment_failure_count: Number(business.payment_failure_count || 0) + 1,
        payment_last_error: message,
        payment_grace_ends_at: graceEndsAt,
        payment_restricted_at: restrictedAt,
        payment_attempted_at: now.toISOString(),
      });
      return { action: 'reconciled_failure', nextRetryAt };
    }

    const updatedAttempt = await updateAttempt(attempt.id, { provider_status: status || 'unknown' }, attempt.status);
    if (!Array.isArray(updatedAttempt) || updatedAttempt.length !== 1) return { action: 'attempt_already_processed' };
    return { action: 'awaiting_provider', attempt: attempt.attempt_number, providerStatus: status || 'unknown' };
  } catch (error) {
    console.error('[subscription-lifecycle] Payment reconciliation failed:', error?.message || error);
    return { action: 'reconciliation_required', attempt: attempt.attempt_number };
  }
}

async function processCharge(business, periodStart, now) {
  const plan = normalizePlanId(business.current_plan || business.subscription_tier);
  const pricing = getPlanPricing(plan, business.billing_cycle || 'monthly', business.total_rooms);
  const amountMinor = Math.round(Number(pricing.amount || 0) * 100);
  const currency = String(pricing.currency || 'ZAR').toUpperCase();
  const consentAmountMinor = Number(business.recurring_consent_amount_minor_units || 0);
  const consentCurrency = String(business.recurring_consent_currency || '').toUpperCase();

  if (
    business.auto_renew_enabled !== true ||
    !business.recurring_consent_at ||
    !business.payment_mandate_id ||
    !business.payment_customer_id ||
    !Number.isInteger(consentAmountMinor) ||
    amountMinor <= 0 ||
    amountMinor > consentAmountMinor ||
    currency !== consentCurrency
  ) {
    return beginRestrictedPeriod(business, now, business.auto_renew_enabled === false ? 'cancelled' : 'failed');
  }

  const existing = await latestAttempts(business.id, periodStart);
  const latest = existing?.[0] || null;
  if (latest?.status === 'succeeded') return { action: 'already_paid', paymentId: latest.provider_payment_id };
  if (latest?.status === 'processing') {
    const started = asDate(latest.request_started_at);
    if (!started || now.getTime() - started.getTime() < 15 * 60 * 1000) return { action: 'awaiting_provider', attempt: latest.attempt_number };
    const updatedAttempt = await updateAttempt(latest.id, {
      status: 'unknown',
      provider_status: 'unknown',
      error_code: 'AMBIGUOUS_PROVIDER_RESULT',
      error_message: 'The provider response was not received; automatic retry is blocked to prevent a duplicate debit',
      completed_at: now.toISOString(),
    }, 'processing');
    if (!Array.isArray(updatedAttempt) || updatedAttempt.length !== 1) return { action: 'attempt_already_processed' };
    return { action: 'reconciliation_required', attempt: latest.attempt_number };
  }
  if (latest?.status === 'unknown' || latest?.status === 'pending') {
    return reconcileExistingAttempt(business, latest, periodStart, now);
  }
  if (latest?.status === 'failed') {
    if (latest.attempt_number >= MAX_ATTEMPTS) return { action: 'retry_limit_reached' };
    const retryAt = asDate(latest.next_retry_at);
    if (retryAt && retryAt > now) return { action: 'retry_scheduled', retryAt: retryAt.toISOString() };
  }

  const attemptNumber = latest ? Number(latest.attempt_number) + 1 : 1;
  const key = idempotencyKey(business.id, periodStart, attemptNumber);
  const attempt = await createAttempt(business, periodStart, attemptNumber, amountMinor, currency, key);

  // Re-read the cancellation flag immediately before contacting Peach. This
  // closes the gap between the scheduler's initial business read and debit.
  const currentRows = await rows(
    `businesses?id=eq.${encodeURIComponent(business.id)}&select=id,auto_renew_enabled,subscription_cancelled_at,payment_mandate_id,payment_customer_id&limit=1`
  );
  const currentBusiness = currentRows?.[0];
  if (
    !currentBusiness ||
    currentBusiness.auto_renew_enabled !== true ||
    currentBusiness.subscription_cancelled_at ||
    currentBusiness.payment_mandate_id !== business.payment_mandate_id ||
    currentBusiness.payment_customer_id !== business.payment_customer_id
  ) {
    const cancelledAttempt = await updateAttempt(attempt.id, {
      status: 'cancelled',
      completed_at: now.toISOString(),
      next_retry_at: null,
      error_code: 'SUBSCRIPTION_CANCELLED_BEFORE_DEBIT',
      error_message: 'Automatic renewal was disabled before the Peach debit request was submitted',
    }, 'processing');
    if (!Array.isArray(cancelledAttempt) || cancelledAttempt.length !== 1) return { action: 'attempt_already_processed' };
    return { action: 'cancelled_before_charge' };
  }

  let result;
  try {
    result = await createPeachCharge(business, attempt, amountMinor, currency, periodStart);
  } catch (error) {
    result = { outcome: 'unknown', providerStatus: 'network_error', code: 'PROVIDER_REQUEST_UNCERTAIN', message: error?.message || 'Peach request outcome is unknown' };
  }

  if (result.outcome === 'succeeded') {
    const nextDue = nextPeriodDate(periodStart, business.billing_cycle);
    const updatedAttempt = await updateAttempt(attempt.id, {
      status: 'succeeded',
      provider_payment_id: result.paymentId,
      provider_status: result.providerStatus,
      completed_at: now.toISOString(),
      next_retry_at: null,
      error_code: null,
      error_message: null,
    }, 'processing');
    if (!Array.isArray(updatedAttempt) || updatedAttempt.length !== 1) return { action: 'attempt_already_processed' };
    await patchBusiness(business.id, {
      subscription_status: 'active',
      payment_status: 'paid',
      payment_attempted_at: now.toISOString(),
      payment_failure_count: 0,
      payment_last_error: null,
      payment_grace_ends_at: null,
      payment_restricted_at: null,
      payment_due_date: nextDue,
      next_billing_date: nextDue,
      last_payment_date: now.toISOString(),
      trial_end: null,
    });
    await sendOnce(
      business,
      `payment-receipt:${periodStart}`,
      'Your FastCheckIn subscription payment was successful',
      billingEmail(business, 'Payment successful', `Your subscription payment of ${currency} ${(amountMinor / 100).toFixed(2)} was successful. Your subscription remains active.`),
    );
    return { action: 'payment_succeeded', paymentId: result.paymentId, amountMinor, currency };
  }

  if (result.outcome === 'failed') {
    const retryDelay = RETRY_DELAY_DAYS[attemptNumber - 1];
    const nextRetryAt = attemptNumber < MAX_ATTEMPTS ? addDays(now, retryDelay) : null;
    const updatedAttempt = await updateAttempt(attempt.id, {
      status: 'failed',
      provider_payment_id: result.paymentId,
      provider_status: result.providerStatus,
      completed_at: now.toISOString(),
      next_retry_at: nextRetryAt,
      error_code: result.code || 'PAYMENT_FAILED',
      error_message: String(result.message || 'Payment failed').slice(0, 500),
    }, 'processing');
    if (!Array.isArray(updatedAttempt) || updatedAttempt.length !== 1) return { action: 'attempt_already_processed' };
    const restrictedAt = business.payment_restricted_at || now.toISOString();
    const graceEndsAt = addDays(restrictedAt, GRACE_DAYS);
    await patchBusiness(business.id, {
      subscription_status: 'checkin_only',
      payment_status: 'failed',
      payment_attempted_at: now.toISOString(),
      payment_failure_count: Number(business.payment_failure_count || 0) + 1,
      payment_last_error: String(result.message || 'Payment failed').slice(0, 500),
      payment_grace_ends_at: graceEndsAt,
      payment_restricted_at: restrictedAt,
    });
    await sendOnce(
      business,
      `payment-failed:${periodStart}:${attemptNumber}`,
      'We could not process your FastCheckIn subscription payment',
      billingEmail(business, 'Payment needs attention', `We could not process your subscription payment. Your overview and guest check-in remain available during the 60-day recovery period, until ${new Date(graceEndsAt).toLocaleDateString('en-ZA')}. Other operational features are restricted. Please contact FastCheckIn support to arrange payment recovery. ${nextRetryAt ? `We will retry automatically on or after ${new Date(nextRetryAt).toLocaleDateString('en-ZA')}.` : 'Automatic retries have ended.'}`),
    );
    return { action: 'payment_failed', attempt: attemptNumber, nextRetryAt };
  }

  const updatedAttempt = await updateAttempt(attempt.id, {
    status: 'unknown',
    provider_payment_id: result.paymentId,
    provider_status: result.providerStatus,
    completed_at: now.toISOString(),
    next_retry_at: null,
    error_code: result.code || 'AMBIGUOUS_PROVIDER_RESULT',
    error_message: String(result.message || 'Payment outcome requires reconciliation').slice(0, 500),
  }, 'processing');
  if (!Array.isArray(updatedAttempt) || updatedAttempt.length !== 1) return { action: 'attempt_already_processed' };
  await patchBusiness(business.id, {
    payment_status: 'pending',
    payment_attempted_at: now.toISOString(),
    payment_last_error: 'Peach payment outcome is being reconciled. No automatic retry will be submitted until its status is confirmed.',
  });
  return { action: 'reconciliation_required', attempt: attemptNumber };
}

async function processBusiness(business, now) {
  if (business.status !== 'approved') return { action: 'ignored', reason: 'business_not_approved' };

  const subscriptionStatus = String(business.subscription_status || '').toLowerCase();
  const trialEnd = asDate(business.trial_end);
  const dueDate = asDate(business.payment_due_date || business.next_billing_date || business.trial_end);
  const graceEnd = asDate(business.payment_grace_ends_at);

  if (subscriptionStatus === 'checkin_only' || subscriptionStatus === 'past_due') {
    if (graceEnd && graceEnd <= now && subscriptionStatus !== 'restricted') {
      await patchBusiness(business.id, { subscription_status: 'restricted' });
      await sendOnce(
        business,
        `payment-restricted:${business.payment_restricted_at || business.payment_grace_ends_at}`,
        'Your FastCheckIn recovery period has ended',
        billingEmail(business, 'Guest check-in is now paused', 'Your 60-day recovery period has ended. Your overview remains available, but new guest check-ins are paused until billing is restored. Your records have been retained.'),
      );
      return { action: 'restricted' };
    }
  }
  if (subscriptionStatus === 'restricted') return { action: 'restricted' };
  if (subscriptionStatus === 'complimentary') return { action: 'complimentary' };

  const isTrial = ['trial', 'trialing'].includes(subscriptionStatus);
  const due = isTrial ? trialEnd : dueDate;
  if (!due) return { action: isTrial ? 'trial_missing_end' : 'not_due', dueAt: null };

  if (isTrial && due > now && business.auto_renew_enabled === true && !business.subscription_cancelled_at) {
    const daysLeft = Math.max(0, Math.ceil((due.getTime() - now.getTime()) / DAY_MS));
    if ([7, 3, 1].includes(daysLeft)) {
      const plan = normalizePlanId(business.current_plan || business.subscription_tier);
      const pricing = getPlanPricing(plan, business.billing_cycle || 'monthly', business.total_rooms);
      const cycleLabel = ['annual', 'yearly'].includes(String(business.billing_cycle || '').toLowerCase()) ? 'year' : 'month';
      const price = `R${Number(pricing.amount || 0).toFixed(2)} per ${cycleLabel}`;
      await sendOnce(
        business,
        `trial-reminder:${business.trial_end}:${daysLeft}`,
        daysLeft === 1 ? 'Your FastCheckIn trial ends tomorrow' : `Your FastCheckIn trial ends in ${daysLeft} days`,
        billingEmail(
          business,
          daysLeft === 1 ? 'Your trial ends tomorrow' : `Your trial ends in ${daysLeft} days`,
          `Your 14-day free trial ends on ${due.toLocaleDateString('en-ZA')}. Unless you cancel before the trial ends, your saved card will be charged automatically for your selected ${plan} subscription: ${price}. You can cancel automatic renewal at any time from Billing settings.`
        )
      );
    }
    return { action: 'trial_active', daysLeft, dueAt: due.toISOString() };
  }
  if (due > now) return { action: isTrial ? 'trial_active' : 'not_due', dueAt: due.toISOString() };

  if (business.subscription_cancelled_at) return beginRestrictedPeriod(business, now, 'cancelled');
  if (business.auto_renew_enabled !== true) return beginRestrictedPeriod(business, now, 'consent_required');

  return processCharge(business, due.toISOString(), now);
}

export const handler = async () => {
  try {
    const response = await rows(
      'businesses?subscription_status=in.(trial,trialing,active,checkin_only,past_due,restricted)&select=id,trading_name,email,status,current_plan,subscription_tier,billing_cycle,total_rooms,subscription_status,trial_start,trial_end,payment_due_date,next_billing_date,auto_renew_enabled,recurring_consent_at,recurring_consent_amount_minor_units,recurring_consent_currency,subscription_cancelled_at,subscription_cancellation_reason,payment_restricted_at,payment_grace_ends_at,payment_attempted_at,payment_failure_count,payment_last_error,payment_customer_id,payment_mandate_id&order=trial_end.asc'
    );
    const now = new Date();
    const results = [];
    for (const business of response || []) {
      try {
        results.push({ id: business.id, ...(await processBusiness(business, now)) });
      } catch (error) {
        console.error(`[subscription-lifecycle] ${business.id}:`, error?.message || error);
        results.push({ id: business.id, action: 'error' });
      }
    }
    return json(200, { processed: results.length, results });
  } catch (error) {
    console.error('[subscription-lifecycle] Fatal error:', error?.message || error);
    return json(500, { error: 'Subscription lifecycle processing failed' });
  }
};

export const config = { schedule: '0 * * * *' };
