import QRCode from 'qrcode';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const TEMPLATE_PATH = resolve(process.cwd(), 'public/Deltabox-FastCheckIn-A4-poster.html');
const escapeHtml = (value = '') => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function buildQrPath(businessId) {
  const url = `https://fastcheckin.co.za/checkin/${encodeURIComponent(businessId)}`;
  const qr = QRCode.create(url, { errorCorrectionLevel: 'Q' });
  const { size, data } = qr.modules;
  const commands = [];
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (data[y * size + x]) commands.push(`M${x + 2} ${y + 2}h1v1h-1z`);
    }
  }
  return commands.join('');
}

export async function buildApplicationQrPosterHtml({ businessName, businessId }) {
  if (!businessId) throw new Error('A business ID is required');
  const name = String(businessName || '').trim();
  if (!name) throw new Error('A guest-facing trading name is required');

  let html = await readFile(TEMPLATE_PATH, 'utf8');
  const escapedName = escapeHtml(name);
  const estimatedWidthAt36 = name.length * 0.62 * 36;
  const fontSize = Math.min(36, Math.max(12, 495 / Math.max(name.length * 0.62, 1)));
  const sizeAttribute = estimatedWidthAt36 > 495 && fontSize === 12
    ? ' textLength="495" lengthAdjust="spacingAndGlyphs"'
    : '';

  html = html.replace(
    '<title>FastCheckIn poster - Deltabox</title>',
    `<title>FastCheckIn poster - ${escapedName}</title>`
  );

  const businessText = /(<text x="297\.64" y="280" font-size=")36(" font-weight="700" fill="#132B45" )>Deltabox<\/text>/;
  if (!businessText.test(html)) throw new Error('The supplied poster template business-name element was not found');
  html = html.replace(businessText, (_match, prefix, suffix) => `${prefix}${fontSize}${suffix}${sizeAttribute}>${escapedName}</text>`);

  const qrPath = buildQrPath(businessId);
  const qrElement = /(<path transform="translate\(170 368\) scale\(5\.688888888888889\)" d=")[^"]*("\/>)/;
  if (!qrElement.test(html)) throw new Error('The supplied poster template QR element was not found');
  html = html.replace(qrElement, `$1${qrPath}$2`);

  return html;
}
