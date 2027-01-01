import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApplicationQrPosterHtml } from '../lib/application-qr-poster-html.js';

test('renders a single A4 portrait poster with a vector QR code and production check-in branding', async () => {
  const businessId = '7417fcbb-7771-4d44-8c7f-ccef573fa24b';
  const html = await buildApplicationQrPosterHtml({ businessName: 'J-Bay Zebra Lodge', businessId });
  assert.match(html, /@page\{size:A4 portrait;margin:0\}/);
  assert.match(html, /width:210mm;height:297mm/);
  assert.match(html, /J-Bay Zebra Lodge/);
  assert.match(html, /SCAN TO CHECK IN/);
  assert.match(html, /<svg class="qr"/);
  assert.match(html, /No app required/);
  assert.match(html, /www\.fastcheckin\.co\.za/);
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
