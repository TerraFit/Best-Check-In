import auth from './_auth.cjs';
import { buildApplicationQrPosterHtml } from './lib/application-qr-poster-html.js';

const { requireBusinessActor, resolveTenant, requireBusinessPermission, authFailure } = auth;
const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Cache-Control': 'no-store'
};

export const handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers, body: '' };
  if (event.httpMethod !== 'GET') return { statusCode: 405, headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'Method Not Allowed' }) };

  const authentication = requireBusinessActor(event);
  if (!authentication.ok) return authFailure(authentication, headers);
  if (!requireBusinessPermission(authentication.principal, 'canManageSettings')) {
    return authFailure({ status: 403, error: 'Missing permission: canManageSettings' }, headers);
  }
  const tenant = resolveTenant(authentication.principal, event.queryStringParameters?.businessId);
  if (!tenant.ok) return authFailure(tenant, headers);

  try {
    const supabaseUrl = process.env.SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_KEY;
    if (!supabaseUrl || !serviceKey) throw new Error('Server configuration error');

    const params = new URLSearchParams({ id: `eq.${tenant.businessId}`, select: 'id,registered_name,legal_name,trading_name,status,service_paused', limit: '1' });
    const response = await fetch(`${supabaseUrl}/rest/v1/businesses?${params}`, {
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, Accept: 'application/json' }
    });
    if (!response.ok) throw new Error('Business profile could not be loaded');
    const rows = await response.json();
    const business = Array.isArray(rows) ? rows[0] : null;
    if (!business) return { statusCode: 404, headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'Business not found' }) };
    if (business.status !== 'approved' || business.service_paused === true) {
      return { statusCode: 403, headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'The guest check-in poster is available once the business account is approved and active.' }) };
    }

    if (!business.trading_name) {
      return { statusCode: 422, headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'A guest-facing trading name is required to generate this poster.' }) };
    }
    const html = await buildApplicationQrPosterHtml({
      businessName: business.trading_name,
      businessId: business.id
    });
    return {
      statusCode: 200,
      headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' },
      body: html
    };
  } catch (error) {
    console.error('[download-business-qr-poster] Failed to generate poster:', error?.message || error);
    return { statusCode: 500, headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'Could not generate the guest check-in poster. Please try again.' }) };
  }
};
