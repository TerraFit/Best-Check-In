import crypto from 'node:crypto';
import { getPlanPricing, normalizePlanId } from './lib/packages.js';
import { getAppBaseUrl } from './lib/app-base-url.js';

const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type' };
const reply = (statusCode, body) => ({ statusCode, headers, body: JSON.stringify(body) });
const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

function config(context) {
  const url = process.env.SUPABASE_URL?.replace(/\/$/, '');
  const key = process.env.SUPABASE_SERVICE_KEY;
  const apiKey = process.env.PEACH_ORCHESTRATION_API_KEY;
  const profileId = process.env.PEACH_PROFILE_ID;
  const baseUrl = process.env.PEACH_ORCHESTRATION_BASE_URL?.replace(/\/$/, '');
  const sdkUrl = process.env.PEACH_ORCHESTRATION_SDK_URL;
  console.log('[peach-registration-card-intent] deploy-context diagnostic', {
    contextReceived: Boolean(context),
    deploy: context?.deploy?.context ?? null,
    deployId: context?.deploy?.id ?? null
  });
  const deployContext = context?.deploy?.context;
  const expectedEnvironment = deployContext === 'production' ? 'production' : 'sandbox';
  if (!['production', 'deploy-preview', 'branch-deploy'].includes(deployContext)) {
    throw new Error('Peach environment does not match the trusted Netlify deploy context');
  }
  if (!url || !key || !apiKey || !profileId || !baseUrl || !sdkUrl) throw new Error('Registration payment service is not configured');
  let parsedBaseUrl;
  try { parsedBaseUrl = new URL(baseUrl); } catch { throw new Error('Invalid Peach Orchestration base URL'); }
  const expectedApiHost = expectedEnvironment === 'production' ? 'app.next.peachpayments.com' : 'app.sandbox-next.peachpayments.com';
  if (parsedBaseUrl.protocol !== 'https:' || parsedBaseUrl.pathname !== '/' || parsedBaseUrl.hostname !== expectedApiHost) throw new Error('Peach API host does not match the trusted deploy environment');
  let parsedSdkUrl;
  try { parsedSdkUrl = new URL(sdkUrl); } catch { throw new Error('Invalid Peach SDK URL'); }
  const sdkHosts = {
    'sdk.sandbox-next.peachpayments.com': new RegExp('^/sandbox/web/[0-9][A-Za-z0-9._-]*/v1/HyperLoader[.]js$'),
    'sdk.next.peachpayments.com': new RegExp('^/prod/web/[0-9][A-Za-z0-9._-]*/v1/HyperLoader[.]js$')
  };
  const expectedSdkHost = expectedEnvironment === 'production' ? 'sdk.next.peachpayments.com' : 'sdk.sandbox-next.peachpayments.com';
  const allowedSdkPath = parsedSdkUrl.hostname === expectedSdkHost ? sdkHosts[parsedSdkUrl.hostname] : null;
  if (
    parsedSdkUrl.protocol !== 'https:' ||
    !allowedSdkPath ||
    !allowedSdkPath.test(parsedSdkUrl.pathname) ||
    parsedSdkUrl.username ||
    parsedSdkUrl.password ||
    parsedSdkUrl.port ||
    parsedSdkUrl.search ||
    parsedSdkUrl.hash
  ) throw new Error('Invalid Peach SDK URL');
  return { url, key, apiKey, profileId, baseUrl, sdkUrl };
}

async function loadApplication(token, context) {
  const { url, key } = config(context);
  const hash = hashToken(token);
  const tokenResponse = await fetch(`${url}/rest/v1/registration_application_tokens?token_hash=eq.${hash}&used_at=is.null&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&select=business_id&limit=1`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` }
  });
  if (!tokenResponse.ok) throw new Error('Could not validate application');
  const tokens = await tokenResponse.json();
  const businessId = tokens?.[0]?.business_id;
  if (!businessId) return null;
  const businessResponse = await fetch(`${url}/rest/v1/businesses?id=eq.${encodeURIComponent(businessId)}&select=id,trading_name,email,phone,current_plan,billing_cycle,total_rooms,status,registration_payment_status,registration_payment_intent_id,auto_renew_enabled,recurring_consent_at,recurring_consent_ip,recurring_consent_user_agent,recurring_consent_version,recurring_consent_amount_minor_units,recurring_consent_currency&limit=1`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` }
  });
  if (!businessResponse.ok) throw new Error('Could not load application');
  const businesses = await businessResponse.json();
  return businesses?.[0] || null;
}

export const handle = async (event, context) => {
  if (event.httpMethod === 'OPTIONS') return reply(204, {});
  if (event.httpMethod !== 'POST') return reply(405, { error: 'Method not allowed' });
  try {
    const { registrationToken } = JSON.parse(event.body || '{}');
    if (typeof registrationToken !== 'string' || registrationToken.length < 32 || registrationToken.length > 128) return reply(400, { error: 'Valid application token is required' });
    const business = await loadApplication(registrationToken, context);
    if (!business || business.status !== 'pending') return reply(404, { error: 'Application not found or expired' });
    if (business.registration_payment_status === 'verified') return reply(409, { error: 'Card validation is already complete' });
    if (
      business.auto_renew_enabled !== true ||
      !business.recurring_consent_at ||
      !business.recurring_consent_ip ||
      !business.recurring_consent_user_agent ||
      !business.recurring_consent_version ||
      !Number.isInteger(Number(business.recurring_consent_amount_minor_units)) ||
      Number(business.recurring_consent_amount_minor_units) <= 0 ||
      !business.recurring_consent_currency
    ) {
      return reply(409, { error: 'Explicit recurring billing consent must be completed before card validation.' });
    }

    const { url, key, apiKey, profileId, baseUrl, sdkUrl } = config(context);
    const plan = normalizePlanId(business.current_plan);
    const pricing = getPlanPricing(plan, business.billing_cycle || 'monthly', business.total_rooms);
    const acceptedAmountMinor = Number(business.recurring_consent_amount_minor_units);
    const currentAmountMinor = Math.round(Number(pricing.amount || 0) * 100);
    const acceptedCurrency = String(business.recurring_consent_currency).toUpperCase();
    const currentCurrency = String(pricing.currency || 'ZAR').toUpperCase();
    if (pricing.contactSales || currentAmountMinor <= 0 || currentAmountMinor !== acceptedAmountMinor || currentCurrency !== acceptedCurrency) {
      return reply(409, { error: 'The subscription price has changed since consent was recorded. Please restart registration and review the current billing terms.' });
    }
    const customerId = `fc_${business.id}`;
    const acceptedAt = new Date(business.recurring_consent_at).toISOString();
    // Reconcile an existing intent before creating another. A shopper may
    // return from Peach without browser query parameters, or reload mid-3DS.
    if (business.registration_payment_intent_id) {
      const existingResponse = await fetch(`${baseUrl}/api/payments/${encodeURIComponent(business.registration_payment_intent_id)}?force_sync=true`, {
        headers: { 'api-key': apiKey, Accept: 'application/json' }
      });
      const existing = await existingResponse.json().catch(() => ({}));
      if (!existingResponse.ok) return reply(502, { error: 'Could not resume the existing Peach card validation session.' });
      const existingStatus = String(existing.status || existing.payment_status || '').toLowerCase();
      if (existingStatus === 'succeeded') {
        return reply(409, { error: 'Card validation has already completed. Please check its status.' });
      }
      if (['processing', 'requires_customer_action', 'requires_action'].includes(existingStatus)) {
        const nextActionUrl = existing.next_action?.type === 'redirect_to_url'
          ? existing.next_action.redirect_to_url
          : null;
        return reply(202, {
          success: true,
          pending: true,
          peachStatus: existingStatus,
          redirectUrl: nextActionUrl,
          message: nextActionUrl
            ? 'Your bank requires one more secure verification step. Redirecting you to Peach…'
            : 'Your existing Peach card validation is still processing. Please check again shortly.'
        });
      }
      const existingClientSecret = existing.client_secret || existing.clientSecret;
      if (existingClientSecret && ['requires_payment_method', 'requires_confirmation'].includes(existingStatus)) {
        return reply(200, {
          success: true,
          clientSecret: existingClientSecret,
          paymentId: business.registration_payment_intent_id,
          publishableKey: process.env.PEACH_PUBLISHABLE_KEY || null,
          baseUrl,
          sdkUrl
        });
      }
      if (!['failed', 'cancelled', 'requires_payment_method'].includes(existingStatus)) {
        return reply(202, {
          success: true,
          pending: true,
          peachStatus: existingStatus || 'unknown',
          message: 'Your existing Peach card validation is being checked. Please try checking its status again shortly.'
        });
      }
      // A failed/cancelled intent, or an empty requires_payment_method intent
      // with no resumable client secret, can be replaced by a fresh attempt.
    }

    const amountLimit = Math.ceil(acceptedAmountMinor * 1.3);
    if (!Number.isFinite(amountLimit) || amountLimit <= 0) return reply(400, { error: 'Selected subscription pricing is invalid' });

    const peachResponse = await fetch(`${baseUrl}/api/payments`, {
      method: 'POST',
      headers: { 'api-key': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        profile_id: profileId,
        amount: 0,
        currency: pricing.currency || 'ZAR',
        confirm: false,
        capture_method: 'automatic',
        authentication_type: 'three_ds',
        setup_future_usage: 'off_session',
        description: `FastCheckIn ${plan} registration card validation (no charge)`,
        customer: { id: customerId, email: business.email, name: business.trading_name, phone: business.phone || undefined },
        mandate_data: {
          customer_acceptance: {
            acceptance_type: 'online',
            accepted_at: acceptedAt,
            online: {
              ip_address: business.recurring_consent_ip,
              user_agent: business.recurring_consent_user_agent
            }
          },
          mandate_type: { multi_use: { amount: amountLimit, currency: pricing.currency || 'ZAR' } }
        },
        metadata: { business_id: business.id, purpose: 'fastcheckin_registration_card_mandate', plan_id: plan, billing_cycle: business.billing_cycle || 'monthly', recurring_consent_version: business.recurring_consent_version, recurring_consent_amount_minor_units: acceptedAmountMinor },
        return_url: `${getAppBaseUrl(event)}/registration-payment#token=${encodeURIComponent(registrationToken)}`,
        is_iframe_redirection_enabled: true
      })
    });
    const responseContentType = peachResponse.headers.get('content-type') || 'unknown';
    const responseRequestId = peachResponse.headers.get('x-request-id')
      || peachResponse.headers.get('request-id')
      || peachResponse.headers.get('trace-id')
      || null;
    const responseText = await peachResponse.text();
    let peach = {};
    let responseFormat = 'non_json';
    try {
      peach = responseText ? JSON.parse(responseText) : {};
      responseFormat = 'json';
    } catch {
      // Do not return or log raw upstream response bodies.
    }

    const safeDiagnosticText = (value) => {
      if (typeof value !== 'string') return null;
      return value
        .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted-email]')
        .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
        .replace(/(?:registrationToken|token)=([^&\s]+)/gi, '$1=[redacted]')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 240) || null;
    };
    const peachErrorCode = safeDiagnosticText(
      peach.error_code || peach.code || peach.error?.code || peach.type
    );
    const peachErrorMessage = safeDiagnosticText(
      peach.error_message || peach.message || peach.error?.message || peach.error_description
    );

    if (!peachResponse.ok) {
      const diagnostic = {
        provider: 'Peach',
        httpStatus: peachResponse.status,
        httpStatusText: peachResponse.statusText || null,
        responseContentType,
        responseFormat,
        requestId: responseRequestId,
        errorCode: peachErrorCode
      };
      console.error('[peach-registration-card-intent] Peach API rejected request:', diagnostic);
      return reply(502, {
        error: 'Peach could not start card validation',
        diagnostic: {
          ...diagnostic,
          message: peachErrorMessage
        }
      });
    }
    const paymentId = peach.id || peach.payment_id;
    const clientSecret = peach.client_secret || peach.clientSecret;
    if (!paymentId || !clientSecret) return reply(502, { error: 'Peach returned an incomplete card validation session' });

    const update = await fetch(`${url}/rest/v1/businesses?id=eq.${encodeURIComponent(business.id)}&status=eq.pending`, {
      method: 'PATCH',
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ payment_provider: 'peach', payment_customer_id: customerId, registration_payment_intent_id: paymentId, registration_payment_status: 'intent_created', payment_status: 'pending', updated_at: new Date().toISOString() })
    });
    if (!update.ok) {
      console.error('[peach-registration-card-intent] Failed to persist intent:', await update.text());
      return reply(500, { error: 'Could not save card validation session' });
    }
    return reply(200, { success: true, clientSecret, paymentId, publishableKey: process.env.PEACH_PUBLISHABLE_KEY || null, baseUrl, sdkUrl });
  } catch (error) {
    console.error('[peach-registration-card-intent] Error:', error?.message || error);
    return reply(500, { error: 'Could not start card validation' });
  }
};

/**
 * Netlify's modern handler receives the trusted Netlify Context as its second
 * argument. Keep the named Lambda-style handler for focused unit tests, but
 * expose this adapter as the deployed entry point so context.deploy.context
 * is the real deploy context (not an AWS Lambda context object).
 */
export default async (request, context) => {
  const requestUrl = new URL(request.url);
  const event = {
    httpMethod: request.method,
    headers: { ...Object.fromEntries(request.headers.entries()), host: requestUrl.host },
    body: ['GET', 'HEAD'].includes(request.method) ? null : await request.text(),
    queryStringParameters: Object.fromEntries(requestUrl.searchParams.entries()),
    rawUrl: request.url,
    isBase64Encoded: false
  };
  const result = await handle(event, context);
  const statusCode = result.statusCode || 200;
  return new Response(statusCode === 204 || statusCode === 304 ? null : (result.body ?? null), {
    status: statusCode,
    headers: result.headers
  });
};
