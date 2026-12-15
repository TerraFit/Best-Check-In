// Temporary, read-only diagnostic for password recovery.
// Restricted to the PR #86 Deploy Preview; remove after troubleshooting.
export const handler = async function (event) {
  const headers = {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store'
  };

  if (event.httpMethod !== 'GET') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method Not Allowed' }) };
  }

  let previewHost = '';
  try {
    previewHost = new URL(process.env.DEPLOY_PRIME_URL || '').hostname;
  } catch {
    // The explicit Deploy Preview context check below remains available.
  }

  const isPr86Preview =
    process.env.CONTEXT === 'deploy-preview' ||
    previewHost === 'deploy-preview-86--fastcheckin.netlify.app' ||
    previewHost === '6b216629a32f5ed3a4809f6b--fastcheckin.netlify.app';

  if (!isPr86Preview) {
    return { statusCode: 404, headers, body: JSON.stringify({ error: 'Not Found' }) };
  }

  const rawUrl = String(process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = process.env.SUPABASE_SERVICE_KEY;

  let projectRef = 'unavailable';
  try {
    const hostname = new URL(rawUrl).hostname;
    if (hostname.endsWith('.supabase.co')) {
      projectRef = hostname.slice(0, -'.supabase.co'.length);
    } else {
      projectRef = 'non-standard-host';
    }
  } catch {
    // Keep the response free of raw environment values.
  }

  if (!rawUrl || !key) {
    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        context: 'deploy-preview',
        supabaseProjectRef: projectRef,
        businessesTable: 'not-tested',
        configuration: 'missing-required-variable'
      })
    };
  }

  try {
    const response = await fetch(`${rawUrl}/rest/v1/businesses?select=id&limit=1`, {
      method: 'GET',
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        Accept: 'application/json'
      }
    });

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        context: 'deploy-preview',
        supabaseProjectRef: projectRef,
        businessesTable: response.ok ? 'reachable' : 'query-failed',
        httpStatus: response.status,
        configuration: 'present'
      })
    };
  } catch {
    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        context: 'deploy-preview',
        supabaseProjectRef: projectRef,
        businessesTable: 'connection-failed',
        configuration: 'present'
      })
    };
  }
};
