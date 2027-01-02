import { createClient } from '@supabase/supabase-js';
import superAdminAuth from './_superAdminAuth.cjs';

const { requireSuperAdmin, authFailure } = superAdminAuth;

export const handler = async function(event) {
  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
  };

  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers, body: '' };
  if (event.httpMethod !== 'POST') return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method Not Allowed' }) };

  const auth = requireSuperAdmin(event);
  if (!auth.ok) return authFailure(auth, headers);

  const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

  try {
    const { businessId } = JSON.parse(event.body || '{}');
    if (!businessId) return { statusCode: 400, headers, body: JSON.stringify({ error: 'Business ID required' }) };

    const { data, error } = await supabase.from('businesses').update({ status: 'approved', deleted_at: null }).eq('id', businessId).eq('status', 'archived').select().single();
    if (error) {
      console.error('Restore error:', error);
      return { statusCode: 500, headers, body: JSON.stringify({ error: 'Failed to restore business' }) };
    }
    if (!data) return { statusCode: 404, headers, body: JSON.stringify({ error: 'Business not found or not archived' }) };

    return { statusCode: 200, headers, body: JSON.stringify({ success: true, message: 'Business restored successfully', business: data }) };
  } catch (error) {
    console.error('Unhandled restore business error:', error?.message || error);
    if (error instanceof SyntaxError) {
      return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid JSON in request body' }) };
    }
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'Internal server error' }) };
  }
};
