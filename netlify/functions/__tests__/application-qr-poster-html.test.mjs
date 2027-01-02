import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApplicationQrPosterHtml } from '../lib/application-qr-poster-html.js';

test('renders the supplied A4 portrait poster layout with a logo, registered name, vector QR and full footer', async () => {
  const businessId = '7417fcbb-7771-4d44-8c7f-ccef573fa24b';
  const businessName = 'Jeffreys Bay Zebra Sanctuary Lodge & Bike Park Pty Ltd';
  const html = await buildApplicationQrPosterHtml({ businessName, businessId });
  assert.match(html, /@page\{size:A4 portrait;margin:0\}/);
  assert.match(html, /width:210mm;height:297mm/);
  assert.ok(html.includes(businessName));
  assert.ok(html.includes('data:image/webp;base64,'));
  assert.ok(!html.includes('fastcheckin-logo.png'));
  assert.match(html, /FastCheckIn — Hospitality, Connected/);
  assert.match(html, /SCAN TO CHECK IN/);
  assert.match(html, /<svg class="qr"/);
  assert.match(html, /No app required/);
  assert.match(html, /Powered by FastCheckIn/);
  assert.match(html, /www\.fastcheckin\.co\.za/);
  assert.match(html, /white-space:nowrap;overflow:visible/);
  assert.match(html, /font-family:Poppins,Arial,sans-serif/);
});

test('escapes business names before inserting them into poster HTML', async () => {
  const html = await buildApplicationQrPosterHtml({
    businessName: '<img src=x onerror=alert(1)>',
    businessId: '7417fcbb-7771-4d44-8c7f-ccef573fa24b'
  });
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(!html.includes('<div class="business"><img'));
});
