import crypto from 'node:crypto';
import { Resend } from 'resend';
import { getAppBaseUrl } from './lib/app-base-url.js';
import { getPlanPricing, normalizePlanId } from './lib/packages.js';
import { buildApplicationConfirmationEmail } from './lib/application-confirmation-email.js';
import { FASTCHECKIN_BRAND_HEADER_BYTES } from './lib/application-qr-poster-assets.js';
import { buildApplicationQrPosterHtml } from './lib/application-qr-poster-html.js';

const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type' };
const reply = (statusCode, body) => ({ statusCode, headers, body: JSON.stringify(body) });
const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

export const sendApplicationConfirmation = async ({ event, supabaseUrl, serviceKey, business, resendClient }) => {
  if (!business?.email || !process.env.RESEND_API_KEY) return false;
  if (business.registration_confirmation_sent_at || business.registration_confirmation_email_status === 'sent') return true;

  // Claim atomically before creating a setup token or contacting Resend. Parallel
  // Peach return/poll requests can therefore produce only one send attempt.
  const claimToken = crypto.randomUUID();
  const claimedAt = new Date().toISOString();
  const claimResponse = await fetch(`${supabaseUrl}/rest/v1/rpc/claim_business_registration_confirmation_email`, {
    method: 'POST',
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_business_id: business.id, p_claim_token: claimToken, p_claimed_at: claimedAt })
  });
  if (!claimResponse.ok) throw new Error('Could not claim the application confirmation email');
  const claimed = await claimResponse.json();
  if (claimed !== true) return false;

  const releaseClaim = async (message) => {
    const response = await fetch(`${supabaseUrl}/rest/v1/businesses?id=eq.${encodeURIComponent(business.id)}&registration_confirmation_email_status=eq.sending&registration_confirmation_email_claim_token=eq.${encodeURIComponent(claimToken)}`, {
      method: 'PATCH',
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({
        registration_confirmation_email_status: 'failed',
        registration_confirmation_email_claimed_at: null,
        registration_confirmation_email_claim_token: null,
        registration_confirmation_email_error: String(message || 'Email could not be sent').slice(0, 500)
      })
    });
    if (!response.ok) console.error('[peach-confirm-registration-card] Could not release failed email claim:', response.status);
  };

  let sendAttemptStarted = false;
  try {
    const setupToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashToken(setupToken);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const tokenResponse = await fetch(`${supabaseUrl}/rest/v1/rpc/issue_business_account_setup_token`, {
      method: 'POST',
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_business_id: business.id, p_token_hash: tokenHash, p_expires_at: expiresAt })
    });
    if (!tokenResponse.ok) {
      await releaseClaim('Could not create applicant account setup token');
      throw new Error('Could not create applicant account setup token');
    }

    const setupUrl = `${getAppBaseUrl(event)}/set-password#token=${encodeURIComponent(setupToken)}`;
    const businessName = String(business.registered_name || business.legal_name || business.trading_name || 'your business');
    const plan = String(business.current_plan || business.subscription_tier || 'selected package');
    const billingCycle = String(business.billing_cycle || 'monthly').toLowerCase();
    const isAnnual = billingCycle === 'annual' || billingCycle === 'yearly';
    const billingLabel = isAnnual ? 'Annual billing' : 'Monthly billing';
    const pricing = getPlanPricing(normalizePlanId(plan), isAnnual ? 'yearly' : 'monthly', business.total_rooms);
    const priceLabel = pricing.contactSales
      ? 'Contact FastCheckIn for an Enterprise quotation'
      : new Intl.NumberFormat('en-ZA', { style: 'currency', currency: pricing.currency || 'ZAR' }).format(pricing.amount) + (isAnnual ? ' per year' : ' per month');

    const appBaseUrl = getAppBaseUrl(event);
    const posterUrl = `${appBaseUrl}/.netlify/functions/business-qr-poster?businessId=${encodeURIComponent(business.id)}`;
    // The dashboard and email attachment are generated from this one shared HTML source.
    const posterHtml = await buildApplicationQrPosterHtml({ businessName, businessId: business.id });

    const email = buildApplicationConfirmationEmail({
      recipientEmail: business.email,
      businessName,
      plan: plan.charAt(0).toUpperCase() + plan.slice(1),
      billingLabel,
      priceLabel,
      setupUrl,
      logoCid: 'fastcheckin-logo',
      posterUrl
    });
    const resend = resendClient || new Resend(process.env.RESEND_API_KEY);
    sendAttemptStarted = true;
    const result = await resend.emails.send({
      from: 'FastCheckIn <noreply@fastcheckin.co.za>',
      to: [business.email],
      subject: email.subject,
      html: email.html,
      text: email.text,
      attachments: [{
        filename: 'fastcheckin-brand-header.webp',
        content: FASTCHECKIN_BRAND_HEADER_BYTES.toString('base64'),
        contentType: 'image/webp',
        contentId: 'fastcheckin-logo'
      }, {
        filename: 'FastCheckIn-Guest-Check-in-Poster-A4.html',
        content: Buffer.from(posterHtml, 'utf8').toString('base64'),
        contentType: 'text/html; charset=utf-8'
      }]
    });
    if (result?.error) {
      await releaseClaim(result.error.message || 'Resend rejected the confirmation email');
      throw new Error(result.error.message || 'Confirmation email was rejected');
    }

    const sentAt = new Date().toISOString();
    const audit = await fetch(`${supabaseUrl}/rest/v1/businesses?id=eq.${encodeURIComponent(business.id)}&registration_confirmation_email_status=eq.sending&registration_confirmation_email_claim_token=eq.${encodeURIComponent(claimToken)}`, {
      method: 'PATCH',
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
      body: JSON.stringify({
        registration_confirmation_sent_at: sentAt,
        registration_confirmation_email_status: 'sent',
        registration_confirmation_email_claimed_at: null,
        registration_confirmation_email_claim_token: null,
        registration_confirmation_email_error: null,
        updated_at: sentAt
      })
    });
    if (!audit.ok) {
      console.error('[peach-confirm-registration-card] Email was accepted but the sent state could not be recorded:', audit.status);
      // Keep the claim in "sending": retrying an email whose delivery result is
      // uncertain could send a duplicate. Reconcile this state manually.
      return false;
    }
    const rows = await audit.json().catch(() => []);
    if (!Array.isArray(rows) || rows.length !== 1) {
      console.error('[peach-confirm-registration-card] Email was accepted but its claim could not be confirmed.');
      return false;
    }
    return true;
  } catch (error) {
    // A thrown network error after the Resend call begins has an ambiguous
    // delivery outcome. Keep the claim locked rather than risking a duplicate.
    if (!sendAttemptStarted) await releaseClaim(error?.message || error);
    throw error;
  }
};

export const handle = async (event, context) => {
  if (event.httpMethod === 'OPTIONS') return reply(204, {});
  if (event.httpMethod !== 'POST') return reply(405, { error: 'Method not allowed' });
  try {
    const { registrationToken } = JSON.parse(event.body || '{}');
    if (typeof registrationToken !== 'string' || registrationToken.length < 32 || registrationToken.length > 128) {
      return reply(400, { error: 'Valid application token is required' });
    }

    const supabaseUrl = process.env.SUPABASE_URL?.replace(/\/$/, '');
    const serviceKey = process.env.SUPABASE_SERVICE_KEY;
    const apiKey = process.env.PEACH_ORCHESTRATION_API_KEY;
    const baseUrl = process.env.PEACH_ORCHESTRATION_BASE_URL?.replace(/\/$/, '');
    const deployContext = context?.deploy?.context;
    const peachBaseUrlForDiagnostics = process.env.PEACH_ORCHESTRATION_BASE_URL;
    let peachEnvironmentForDiagnostics = 'missing';
    try {
      const peachHost = new URL(peachBaseUrlForDiagnostics).hostname;
      peachEnvironmentForDiagnostics = peachHost === 'app.sandbox-next.peachpayments.com'
        ? 'sandbox'
        : peachHost === 'app.next.peachpayments.com'
          ? 'production'
          : 'unrecognised-host';
    } catch {
      if (peachBaseUrlForDiagnostics) peachEnvironmentForDiagnostics = 'invalid-url';
    }
    console.log('[peach-confirm-registration-card] deploy-context diagnostic', {
      deploy: deployContext ?? null,
      deployId: context?.deploy?.id ?? null,
      peachEnv: peachEnvironmentForDiagnostics
    });
    const expectedEnvironment = deployContext === 'production' ? 'production' : 'sandbox';
    if (!['production', 'deploy-preview', 'branch-deploy'].includes(deployContext)) {
      return reply(503, { error: 'Peach environment does not match the trusted Netlify deploy context' });
    }
    if (!supabaseUrl || !serviceKey || !apiKey || !baseUrl) return reply(500, { error: 'Registration payment service is not configured' });
    let parsedBaseUrl;
    try { parsedBaseUrl = new URL(baseUrl); } catch { return reply(500, { error: 'Invalid Peach Orchestration base URL' }); }
    const expectedApiHost = expectedEnvironment === 'production' ? 'app.next.peachpayments.com' : 'app.sandbox-next.peachpayments.com';
    if (parsedBaseUrl.protocol !== 'https:' || parsedBaseUrl.pathname !== '/' || parsedBaseUrl.hostname !== expectedApiHost) {
      return reply(500, { error: 'Peach API host does not match the trusted deploy environment' });
    }

    const tokenHash = hashToken(registrationToken);
    const tokenResponse = await fetch(`${supabaseUrl}/rest/v1/registration_application_tokens?token_hash=eq.${tokenHash}&used_at=is.null&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&select=business_id&limit=1`, {
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` }
    });
    if (!tokenResponse.ok) throw new Error('Application token lookup failed');
    const tokenRows = await tokenResponse.json();
    const businessId = tokenRows?.[0]?.business_id;
    if (!businessId) return reply(404, { error: 'Application not found or expired' });

    const businessResponse = await fetch(`${supabaseUrl}/rest/v1/businesses?id=eq.${encodeURIComponent(businessId)}&status=eq.pending&select=id,registered_name,legal_name,trading_name,email,current_plan,subscription_tier,billing_cycle,total_rooms,registration_confirmation_sent_at,registration_confirmation_email_status,registration_payment_intent_id,registration_payment_status,payment_customer_id&limit=1`, {
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` }
    });
    if (!businessResponse.ok) throw new Error('Application lookup failed');
    const business = (await businessResponse.json())?.[0];
    if (!business) return reply(404, { error: 'Pending application not found' });
    if (business.registration_payment_status === 'verified') {
      let confirmationEmailSent = false;
      try { confirmationEmailSent = await sendApplicationConfirmation({ event, supabaseUrl, serviceKey, business }); }
      catch (emailError) { console.error('[peach-confirm-registration-card] Confirmation email could not be sent:', emailError?.message || emailError); }
      return reply(200, { success: true, verified: true, businessName: business.trading_name, email: business.email, confirmationEmailSent });
    }

    const paymentId = business.registration_payment_intent_id;
    if (!paymentId) return reply(409, { error: 'No card validation session exists yet', code: 'no_payment_intent' });

    // Peach may return the shopper without a usable final browser status. Force a
    // server-side synchronisation before deciding whether the mandate is valid.
    const peachResponse = await fetch(`${baseUrl}/api/payments/${encodeURIComponent(paymentId)}?force_sync=true`, {
      headers: { 'api-key': apiKey, Accept: 'application/json' }
    });
    const peach = await peachResponse.json().catch(() => ({}));
    if (!peachResponse.ok) {
      console.error('[peach-confirm-registration-card] Peach lookup failed:', {
        status: peachResponse.status,
        code: peach.error_code || peach.code || null
      });
      return reply(502, { error: 'Could not verify card validation with Peach' });
    }

    const status = String(peach.status || peach.payment_status || '').toLowerCase();
    const mandateId = peach.mandate_id
      || peach.mandate?.id
      || peach.recurring_details?.mandate_id
      || peach.payment_method?.mandate_id
      || peach.connector_mandate_id
      || null;
    const customerId = peach.customer_id || peach.customer?.id || business.payment_customer_id || null;

    if (status !== 'succeeded' || !mandateId || !customerId) {
      const retryable = ['failed', 'cancelled', 'requires_payment_method'].includes(status);
      let redirectUrl = null;
      const candidateRedirect = peach.next_action?.type === 'redirect_to_url'
        ? peach.next_action.redirect_to_url
        : null;
      if (candidateRedirect) {
        try {
          const parsedRedirect = new URL(candidateRedirect);
          if (parsedRedirect.protocol === 'https:' && parsedRedirect.hostname === parsedBaseUrl.hostname) {
            redirectUrl = candidateRedirect;
          }
        } catch { /* Ignore malformed provider redirect URLs. */ }
      }
      return reply(202, {
        success: false,
        verified: false,
        peachStatus: status || 'unknown',
        retryable,
        redirectUrl,
        message: retryable
          ? 'The previous card attempt was not completed. You can safely try card validation again.'
          : redirectUrl
            ? 'Your bank requires one more secure verification step. Redirecting you to Peach…'
            : 'Peach is still confirming your card. Please wait a moment and check again.'
      });
    }

    const now = new Date().toISOString();
    const updateResponse = await fetch(`${supabaseUrl}/rest/v1/businesses?id=eq.${encodeURIComponent(businessId)}&status=eq.pending&registration_payment_intent_id=eq.${encodeURIComponent(paymentId)}`, {
      method: 'PATCH',
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
      body: JSON.stringify({
        payment_provider: 'peach',
        payment_customer_id: customerId,
        payment_mandate_id: mandateId,
        payment_method: 'card',
        payment_status: 'authorized',
        registration_payment_status: 'verified',
        registration_card_verified_at: now,
        updated_at: now
      })
    });
    if (!updateResponse.ok) throw new Error(`Could not save verified mandate (${updateResponse.status})`);
    const updated = await updateResponse.json();
    if (!Array.isArray(updated) || updated.length !== 1) return reply(409, { error: 'Application changed before card validation could be recorded' });
    let confirmationEmailSent = false;
    try { confirmationEmailSent = await sendApplicationConfirmation({ event, supabaseUrl, serviceKey, business }); }
    catch (emailError) { console.error('[peach-confirm-registration-card] Confirmation email could not be sent:', emailError?.message || emailError); }
    return reply(200, { success: true, verified: true, businessName: business.trading_name, email: business.email, confirmationEmailSent, message: 'Card validated. No payment has been taken.' });
  } catch (error) {
    console.error('[peach-confirm-registration-card] Error:', error?.message || error);
    return reply(500, { error: 'Could not confirm card validation' });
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
