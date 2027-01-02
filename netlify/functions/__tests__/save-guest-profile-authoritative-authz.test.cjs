const test = require('node:test');
const assert = require('node:assert/strict');

const ORIGINAL_ENV = { ...process.env };
const originalFetch = global.fetch;

function loadHandler() {
  const path = require.resolve('../save-guest-profile.js');
  delete require.cache[path];
  return require(path).handler;
}

function event({ method = 'POST', email, businessId, bookingId, profileData = {} } = {}) {
  return {
    httpMethod: method,
    body: JSON.stringify({
      ...(email !== undefined ? { email } : {}),
      ...(businessId !== undefined ? { businessId } : {}),
      ...(bookingId !== undefined ? { bookingId } : {}),
      profileData,
    }),
  };
}

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

function approvedBusiness(id = 'biz-a', subscriptionStatus = 'active') {
  return [{ id, status: 'approved', subscription_status: subscriptionStatus }];
}

function setConfiguredEnv() {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_KEY = 'service-key';
}

function restoreEnv() {
  process.env = { ...ORIGINAL_ENV };
  global.fetch = originalFetch;
}

test.afterEach(restoreEnv);

test('OPTIONS remains public', async () => {
  setConfiguredEnv();
  const handler = loadHandler();
  const response = await handler(event({ method: 'OPTIONS' }));
  assert.equal(response.statusCode, 204);
});

test('non-POST methods are rejected before database access', async () => {
  setConfiguredEnv();
  let fetchCalls = 0;
  global.fetch = async () => { fetchCalls += 1; return jsonResponse([]); };
  const response = await loadHandler()(event({
    method: 'GET', email: 'guest@example.com', businessId: 'biz-a', bookingId: 'booking-1',
  }));
  assert.equal(response.statusCode, 405);
  assert.equal(fetchCalls, 0);
});

test('missing email is rejected before data-layer access', async () => {
  setConfiguredEnv();
  let fetchCalls = 0;
  global.fetch = async () => { fetchCalls += 1; return jsonResponse([]); };
  const response = await loadHandler()({
    httpMethod: 'POST',
    body: JSON.stringify({ businessId: 'biz-a', bookingId: 'booking-1', profileData: {} }),
  });
  assert.equal(response.statusCode, 400);
  assert.equal(fetchCalls, 0);
});

test('missing businessId is rejected before data-layer access', async () => {
  setConfiguredEnv();
  let fetchCalls = 0;
  global.fetch = async () => { fetchCalls += 1; return jsonResponse([]); };
  const response = await loadHandler()({
    httpMethod: 'POST',
    body: JSON.stringify({ email: 'guest@example.com', bookingId: 'booking-1', profileData: {} }),
  });
  assert.equal(response.statusCode, 400);
  assert.equal(fetchCalls, 0);
});

test('missing bookingId is rejected before data-layer access', async () => {
  setConfiguredEnv();
  let fetchCalls = 0;
  global.fetch = async () => { fetchCalls += 1; return jsonResponse([]); };
  const response = await loadHandler()({
    httpMethod: 'POST',
    body: JSON.stringify({ email: 'guest@example.com', businessId: 'biz-a', profileData: {} }),
  });
  assert.equal(response.statusCode, 400);
  assert.equal(fetchCalls, 0);
});

test('unknown booking is rejected after verifying the approved business', async () => {
  setConfiguredEnv();
  const urls = [];
  global.fetch = async (url) => {
    urls.push(String(url));
    if (String(url).includes('/businesses?')) return jsonResponse(approvedBusiness());
    return jsonResponse([]);
  };
  const response = await loadHandler()(event({
    email: 'guest@example.com', businessId: 'biz-a', bookingId: 'booking-unknown',
  }));
  assert.equal(response.statusCode, 403);
  assert.equal(urls.length, 2);
  assert.match(urls[0], /businesses\?/);
  assert.match(urls[1], /bookings\?/);
  assert.match(urls[1], /id=eq\.booking-unknown/);
  assert.match(urls[1], /business_id=eq\.biz-a/);
});

test('booking belonging to another business cannot be used', async () => {
  setConfiguredEnv();
  const urls = [];
  global.fetch = async (url) => {
    urls.push(String(url));
    if (String(url).includes('/businesses?')) return jsonResponse(approvedBusiness());
    return jsonResponse([{
      id: 'booking-1', business_id: 'biz-other', guest_email: 'guest@example.com', status: 'confirmed',
    }]);
  };
  const response = await loadHandler()(event({
    email: 'guest@example.com', businessId: 'biz-a', bookingId: 'booking-1',
  }));
  assert.equal(response.statusCode, 403);
  assert.equal(urls.length, 2);
  assert.match(urls[1], /business_id=eq\.biz-a/);
});

test('submitted email must match the authoritative booking email', async () => {
  setConfiguredEnv();
  const urls = [];
  global.fetch = async (url) => {
    urls.push(String(url));
    if (String(url).includes('/businesses?')) return jsonResponse(approvedBusiness());
    return jsonResponse([{
      id: 'booking-1', business_id: 'biz-a', guest_email: 'real-guest@example.com', status: 'confirmed',
    }]);
  };
  const response = await loadHandler()(event({
    email: 'attacker@example.com',
    businessId: 'biz-a',
    bookingId: 'booking-1',
    profileData: { fullName: 'Attacker' },
  }));
  assert.equal(response.statusCode, 403);
  assert.equal(urls.length, 2);
  assert.match(urls[1], /bookings\?/);
});

test('email matching is normalized before authoritative comparison', async () => {
  setConfiguredEnv();
  const urls = [];
  global.fetch = async (url) => {
    urls.push(String(url));
    if (String(url).includes('/businesses?')) return jsonResponse(approvedBusiness());
    return jsonResponse([{
      id: 'booking-1', business_id: 'biz-a', guest_email: 'guest@example.com', status: 'confirmed',
    }]);
  };
  const response = await loadHandler()(event({
    email: '  Guest@Example.COM ',
    businessId: 'biz-a',
    bookingId: 'booking-1',
    profileData: { fullName: 'Jane Doe' },
  }));
  assert.equal(response.statusCode, 200);
  assert.equal(urls.length, 2);
  assert.match(urls[1], /bookings\?/);
  assert.match(urls[1], /business_id=eq\.biz-a/);
  assert.match(urls[1], /id=eq\.booking-1/);
});

test('authorized save validates the tenant booking and does not access global guest_profiles', async () => {
  setConfiguredEnv();
  const urls = [];
  global.fetch = async (url) => {
    urls.push(String(url));
    if (String(url).includes('/businesses?')) return jsonResponse(approvedBusiness());
    return jsonResponse([{
      id: 'booking-1', business_id: 'biz-a', guest_email: 'guest@example.com', status: 'confirmed',
    }]);
  };
  const response = await loadHandler()(event({
    email: 'guest@example.com',
    businessId: 'biz-a',
    bookingId: 'booking-1',
    profileData: { fullName: 'Jane Doe', country: 'CH', phone: '+410000000', passportOrId: 'SECRET' },
  }));
  assert.equal(response.statusCode, 200);
  assert.equal(urls.length, 2);
  assert.match(urls[1], /bookings\?/);
  assert.match(urls[1], /id=eq\.booking-1/);
  assert.match(urls[1], /business_id=eq\.biz-a/);
  assert.doesNotMatch(urls.join('\n'), /guest_profiles/i);
  assert.equal(JSON.parse(response.body).success, true);
});

test('booking validation failure prevents profile mutation', async () => {
  setConfiguredEnv();
  const urls = [];
  global.fetch = async (url) => {
    urls.push(String(url));
    if (String(url).includes('/businesses?')) return jsonResponse(approvedBusiness());
    return { ok: false, status: 503, json: async () => ({}) };
  };
  const response = await loadHandler()(event({
    email: 'guest@example.com', businessId: 'biz-a', bookingId: 'booking-1',
  }));
  assert.equal(response.statusCode, 502);
  assert.equal(urls.length, 2);
});

test('restricted subscription cannot complete a new guest profile check-in', async () => {
  setConfiguredEnv();
  const urls = [];
  global.fetch = async (url) => {
    urls.push(String(url));
    return jsonResponse(approvedBusiness('biz-a', 'restricted'));
  };
  const response = await loadHandler()(event({
    email: 'guest@example.com', businessId: 'biz-a', bookingId: 'booking-1',
  }));
  assert.equal(response.statusCode, 403);
  assert.equal(urls.length, 1);
  assert.match(response.body, /30-day recovery period has ended/);
});

test('malicious business override cannot escape the booking tenant', async () => {
  setConfiguredEnv();
  const urls = [];
  global.fetch = async (url) => {
    urls.push(String(url));
    if (String(url).includes('/businesses?')) return jsonResponse(approvedBusiness('biz-b'));
    return jsonResponse([{
      id: 'booking-a', business_id: 'biz-a', guest_email: 'guest@example.com', status: 'confirmed',
    }]);
  };
  const response = await loadHandler()(event({
    email: 'guest@example.com', businessId: 'biz-b', bookingId: 'booking-a',
  }));
  assert.equal(response.statusCode, 403);
  assert.equal(urls.length, 2);
  assert.match(urls[1], /business_id=eq\.biz-b/);
});
