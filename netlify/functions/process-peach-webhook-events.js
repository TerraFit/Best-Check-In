const supabaseConfig = () => {
  const url = process.env.SUPABASE_URL?.replace(/\/$/, '');
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) throw new Error('Supabase server configuration is missing');
  return { url, key };
};

async function supabase(path, options = {}) {
  const { url, key } = supabaseConfig();
  const response = await fetch(`${url}/rest/v1/${path}`, {
    ...options,
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  if (!response.ok) throw new Error(`Supabase request failed (${response.status}): ${(await response.text()).slice(0, 300)}`);
  return response;
}

async function getRows(path) {
  return (await supabase(path)).json();
}

function contentOf(payload) {
  if (payload?.content && typeof payload.content === 'object') return payload.content;
  if (payload?.data?.object && typeof payload.data.object === 'object') return payload.data.object;
  if (payload?.data && typeof payload.data === 'object') return payload.data;
  return payload || {};
}

function metadataOf(payload, content) {
  if (content?.metadata && typeof content.metadata === 'object') return content.metadata;
  if (payload?.metadata && typeof payload.metadata === 'object') return payload.metadata;
  return {};
}

function eventStatusOf(event, payload, content) {
  return String(
    content?.status || payload?.status || payload?.paymentStatus ||
    payload?.event?.status || payload?.event_type || payload?.eventType ||
    payload?.type || event?.event_status || ''
  ).toLowerCase();
}

function isSuccess(status) {
  return status.includes('succeeded') || status === 'success';
}

function isFailure(status) {
  return status.includes('failed') || status === 'failure' || status.includes('declined') || status.includes('cancelled') || status.includes('canceled');
}

function nextPeriodDate(periodStart, cycle) {
  const date = new Date(periodStart);
  if (['annual', 'yearly'].includes(String(cycle || '').toLowerCase())) date.setUTCFullYear(date.getUTCFullYear() + 1);
  else date.setUTCMonth(date.getUTCMonth() + 1);
  return date.toISOString();
}

async function patchAttempt(id, patch, expectedStatuses) {
  const filter = expectedStatuses?.length
    ? `&status=in.(${expectedStatuses.map(encodeURIComponent).join(',')})`
    : '';
  const response = await supabase(`subscription_payment_attempts?id=eq.${encodeURIComponent(id)}${filter}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ ...patch, updated_at: new Date().toISOString() }),
  });
  return response.json().catch(() => []);
}

async function processRecurringPayment(event, payload, content, metadata, eventStatus) {
  if (metadata.purpose !== 'fastcheckin_subscription_recurring_charge') {
    return { status: 'ignored', reason: 'unrelated_payment_purpose' };
  }

  const businessId = metadata.business_id;
  const attemptId = metadata.payment_attempt_id;
  const paymentId = content?.id || content?.payment_id || content?.paymentId || payload?.payment_id || null;
  if (!businessId || !attemptId || !paymentId) {
    return { status: 'ignored', reason: 'missing_payment_correlation' };
  }

  const attempts = await getRows(
    `subscription_payment_attempts?id=eq.${encodeURIComponent(attemptId)}&business_id=eq.${encodeURIComponent(businessId)}&provider=eq.peach&select=id,business_id,billing_period_start,amount,currency,provider_payment_id,status,attempt_number,idempotency_key,completed_at&limit=1`
  );
  const attempt = attempts?.[0];
  if (!attempt) return { status: 'ignored', reason: 'payment_attempt_not_found' };
  if (attempt.provider_payment_id && attempt.provider_payment_id !== paymentId) {
    return { status: 'ignored', reason: 'provider_payment_id_mismatch' };
  }

  const payloadAmount = content?.amount ?? content?.amount_minor ?? content?.amountMinor;
  const payloadCurrency = content?.currency;
  if (payloadAmount !== undefined && Number(payloadAmount) !== Number(attempt.amount)) {
    return { status: 'ignored', reason: 'amount_mismatch' };
  }
  if (payloadCurrency && String(payloadCurrency).toUpperCase() !== String(attempt.currency).toUpperCase()) {
    return { status: 'ignored', reason: 'currency_mismatch' };
  }

  const now = new Date();
  const paymentCompletedAt = attempt.completed_at || now.toISOString();
  if (isSuccess(eventStatus)) {
    const wasAlreadySucceeded = attempt.status === 'succeeded';
    if (!wasAlreadySucceeded) {
      const updatedAttempt = await patchAttempt(attempt.id, {
        status: 'succeeded',
        provider_payment_id: paymentId,
        provider_status: eventStatus,
        completed_at: now.toISOString(),
        next_retry_at: null,
        error_code: null,
        error_message: null,
      }, ['processing', 'unknown', 'pending', 'failed']);
      if (!Array.isArray(updatedAttempt) || updatedAttempt.length !== 1) {
        const latest = (await getRows(`subscription_payment_attempts?id=eq.${encodeURIComponent(attempt.id)}&select=id,status,provider_payment_id&limit=1`))?.[0];
        if (latest?.status !== 'succeeded' || latest.provider_payment_id !== paymentId) {
          return { status: 'processed', reason: 'attempt_already_terminal' };
        }
      }
    }

    // Reconcile business state even when the attempt was already marked
    // succeeded. This repairs a previous partial failure and is replay-safe.
    const businesses = await getRows(
      `businesses?id=eq.${encodeURIComponent(businessId)}&select=id,billing_cycle,auto_renew_enabled,subscription_cancelled_at&limit=1`
    );
    const business = businesses?.[0];
    if (!business) return { status: 'processed', reason: 'business_missing_after_payment' };
    const nextDue = nextPeriodDate(attempt.billing_period_start, business.billing_cycle);
    await supabase(`businesses?id=eq.${encodeURIComponent(businessId)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        subscription_status: 'active',
        payment_status: 'paid',
        payment_failure_count: 0,
        payment_last_error: null,
        payment_grace_ends_at: null,
        payment_restricted_at: null,
        payment_due_date: nextDue,
        next_billing_date: nextDue,
        last_payment_date: paymentCompletedAt,
        trial_end: null,
        updated_at: now.toISOString(),
      }),
    });
    return { status: 'processed', reason: wasAlreadySucceeded ? 'already_succeeded_business_reconciled' : 'recurring_payment_succeeded' };
  }

  if (isFailure(eventStatus)) {
    if (attempt.status === 'succeeded') return { status: 'processed', reason: 'late_failure_after_success_ignored' };
    const errorMessage = String(content?.error_message || content?.errorMessage || eventStatus || 'Peach payment failed').slice(0, 500);
    const sameRecordedFailure = attempt.status === 'failed' && attempt.provider_payment_id === paymentId;
    if (!sameRecordedFailure) {
      const retryDays = [1, 3, 7];
      const retryAt = Number(attempt.attempt_number) < 4
        ? new Date(now.getTime() + retryDays[Number(attempt.attempt_number) - 1] * 86400000).toISOString()
        : null;
      const updatedAttempt = await patchAttempt(attempt.id, {
        status: 'failed',
        provider_payment_id: paymentId,
        provider_status: eventStatus,
        completed_at: now.toISOString(),
        next_retry_at: retryAt,
        error_code: content?.error_code || 'PEACH_PAYMENT_FAILED',
        error_message: errorMessage,
      }, ['processing', 'unknown', 'pending']);
      if (!Array.isArray(updatedAttempt) || updatedAttempt.length !== 1) {
        const latest = (await getRows(`subscription_payment_attempts?id=eq.${encodeURIComponent(attempt.id)}&select=id,status,provider_payment_id&limit=1`))?.[0];
        if (latest?.status !== 'failed' || latest.provider_payment_id !== paymentId) {
          return { status: 'processed', reason: 'attempt_already_terminal' };
        }
      }
    }
    const businesses = await getRows(
      `businesses?id=eq.${encodeURIComponent(businessId)}&select=id,payment_grace_ends_at,payment_restricted_at,payment_failure_count&limit=1`
    );
    const business = businesses?.[0];
    if (business) {
      const restrictedAt = business.payment_restricted_at || now.toISOString();
      const graceEnd = new Date(new Date(restrictedAt).getTime() + 30 * 86400000).toISOString();
      await supabase(`businesses?id=eq.${encodeURIComponent(businessId)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          subscription_status: 'checkin_only',
          payment_status: 'failed',
          payment_failure_count: Math.max(Number(business.payment_failure_count || 0), Number(attempt.attempt_number || 1)),
          payment_last_error: errorMessage,
          payment_grace_ends_at: graceEnd,
          payment_restricted_at: restrictedAt,
          payment_attempted_at: paymentCompletedAt,
          updated_at: now.toISOString(),
        }),
      });
    }
    return { status: 'processed', reason: 'recurring_payment_failed' };
  }

  return { status: 'ignored', reason: 'unrecognised_payment_status' };
}

async function claimEvent(event) {
  const currentStatus = event.processing_status || 'received';
  const attempts = Number(event.processing_attempts || 0);
  if (attempts >= 5) return false;
  const now = new Date();
  if (currentStatus === 'failed' && event.next_retry_at && new Date(event.next_retry_at) > now) return false;

  let claimFilter = `id=eq.${event.id}&processing_status=eq.${currentStatus}`;
  if (currentStatus === 'processing') {
    const startedAt = event.processing_started_at ? new Date(event.processing_started_at) : null;
    if (!startedAt || now.getTime() - startedAt.getTime() < 15 * 60 * 1000) return false;
    claimFilter += `&processing_started_at=eq.${encodeURIComponent(event.processing_started_at)}`;
  } else if (!['received', 'failed'].includes(currentStatus)) {
    return false;
  }

  const response = await supabase(
    `peach_webhook_events?${claimFilter}`,
    {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        processing_status: 'processing',
        processing_attempts: attempts + 1,
        processing_started_at: now.toISOString(),
        processing_error: null,
      }),
    },
  );
  const claimed = await response.json().catch(() => []);
  return Array.isArray(claimed) && claimed.length === 1;
}

async function finishEvent(id, status, error = null) {
  const now = new Date();
  await supabase(`peach_webhook_events?id=eq.${id}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      processing_status: status,
      processed_at: now.toISOString(),
      processing_error: error ? String(error).slice(0, 500) : null,
      next_retry_at: status === 'failed' ? new Date(now.getTime() + 5 * 60 * 1000).toISOString() : null,
    }),
  });
}

export const handler = async () => {
  try {
    const staleProcessingBefore = encodeURIComponent(
      new Date(Date.now() - 15 * 60 * 1000).toISOString()
    );
    const events = await getRows(
      `peach_webhook_events?or=(processing_status.in.(received,failed),and(processing_status.eq.processing,processing_started_at.lt.${staleProcessingBefore}))&order=received_at.asc&limit=100&select=id,webhook_id,event_type,event_status,payload,received_at,processing_status,processing_attempts,next_retry_at,processing_started_at`
    );
    const results = [];

    for (const event of events || []) {
      try {
        if (!(await claimEvent(event))) continue;
        const payload = event.payload || {};
        const content = contentOf(payload);
        const metadata = metadataOf(payload, content);
        const eventStatus = eventStatusOf(event, payload, content);
        const profileId = content?.profile_id || payload?.profile_id || payload?.profileId || null;

        if (profileId && process.env.PEACH_PROFILE_ID && profileId !== process.env.PEACH_PROFILE_ID) {
          await finishEvent(event.id, 'ignored', 'Peach profile ID mismatch');
          results.push({ id: event.id, status: 'ignored' });
          continue;
        }

        const result = await processRecurringPayment(event, payload, content, metadata, eventStatus);
        await finishEvent(event.id, result.status, result.reason === 'unrecognised_payment_status' ? result.reason : null);
        results.push({ id: event.id, status: result.status, reason: result.reason });
      } catch (error) {
        console.error(`[process-peach-webhook-events] ${event.id}:`, error?.message || error);
        await finishEvent(event.id, 'failed', error?.message || 'Webhook event processing failed').catch(() => undefined);
        results.push({ id: event.id, status: 'failed' });
      }
    }

    return { statusCode: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ processed: results.length, results }) };
  } catch (error) {
    console.error('[process-peach-webhook-events] Fatal:', error?.message || error);
    return { statusCode: 500, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'Webhook processing failed' }) };
  }
};

export const config = { schedule: '*/5 * * * *' };
