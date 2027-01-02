import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApplicationQrPosterHtml } from '../lib/application-qr-poster-html.js';

const businessId = '7417fcbb-7771-4d44-8c7f-ccef573fa24b';

test('uses the supplied A4 template and preserves its branding and footer', async () => {
  const html = await buildApplicationQrPosterHtml({ businessName: 'Deltabox', businessId });
  assert.match(html, /@page\{size:A4;margin:0\}/);
  assert.match(html, /viewBox="0 0 595\.28 841\.89"/);
  assert.match(html, /data:image\/webp;base64,/);
  assert.match(html, /Powered by FastCheckIn/);
  assert.match(html, /www\.fastcheckin\.co\.za/);
  assert.match(html, /SCAN TO CHECK IN/);
  assert.match(html, /Open your camera and point it at the QR code/);
  assert.match(html, /FastCheckIn poster - Deltabox/);
  assert.match(html, /<path transform="translate\(170 368\) scale\(5\.688888888888889\)" d="[^"]+"\/>/);
});


test('uses the guest-facing trading name rather than a legal entity name', async () => {
  const tradingName = 'J-Bay Zebra Lodge';
  const html = await buildApplicationQrPosterHtml({ businessName: tradingName, businessId });
  assert.match(html, /FastCheckIn poster - J-Bay Zebra Lodge/);
  assert.match(html, />J-Bay Zebra Lodge<\/text>/);
  assert.doesNotMatch(html, /Jeffrey's Bay Zebra Lodge And Bike Park Pty Ltd/);
});

test('replaces the template QR artwork with business-specific QR data', async () => {
  const first = await buildApplicationQrPosterHtml({ businessName: 'Deltabox', businessId });
  const second = await buildApplicationQrPosterHtml({
    businessName: 'Another Business',
    businessId: '8417fcbb-7771-4d44-8c7f-ccef573fa24b'
  });
  const qrPath = html => html.match(/<path transform="translate\(170 368\) scale\(5\.688888888888889\)" d="([^"]*)"\/>/)?.[1];
  assert.ok(qrPath(first));
  assert.ok(qrPath(second));
  assert.notEqual(qrPath(first), qrPath(second));
});

test('escapes business names and shrinks long names to the 495-unit width', async () => {
  const unsafe = await buildApplicationQrPosterHtml({
    businessName: '<img src=x onerror=alert(1)>',
    businessId
  });
  assert.ok(unsafe.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(!unsafe.includes('><img src=x onerror=alert(1)>'));

  const longName = 'A Very Long Registered Business Name That Must Fit Within The Poster Width';
  const long = await buildApplicationQrPosterHtml({ businessName: longName, businessId });
  assert.match(long, /font-size="(?:1[2-9]|2[0-9]|3[0-5])"/);
  assert.ok(long.includes(longName));
  assert.match(long, /textLength="495" lengthAdjust="spacingAndGlyphs"/);
});
