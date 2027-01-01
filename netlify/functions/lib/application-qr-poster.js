import QRCode from 'qrcode';
import { deflateSync, inflateSync } from 'node:zlib';

const PAGE_W = 595.28; // A4 portrait, points
const PAGE_H = 841.89;
const ORANGE = '0.776 0.416 0.125';
const NAVY = '0.090 0.169 0.227';

const escapePdfText = (value) => String(value ?? '')
  .normalize('NFKD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/[^\x20-\x7E]/g, '?')
  .replace(/[\\()]/g, '\\$&');

const pdfText = (text, x, y, size, font = 'F1', color = NAVY) =>
  `BT /${font} ${size} Tf ${color} rg 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm (${escapePdfText(text)}) Tj ET`;

const decodePngToRgb = (png) => {
  const data = Buffer.from(png);
  if ( !data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) throw new Error('FastCheckIn logo is not a PNG');
  let width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  const idat = [];
  for (let offset = 8; offset < data.length;) {
    const length = data.readUInt32BE(offset);
    const type = data.toString('ascii', offset + 4, offset + 8);
    const chunk = data.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = chunk.readUInt32BE(0); height = chunk.readUInt32BE(4);
      bitDepth = chunk[8]; colorType = chunk[9]; interlace = chunk[12];
    } else if (type === 'IDAT') idat.push(chunk);
    else if (type === 'IEND') break;
    offset += 12 + length;
  }
  const channels = ({ 2: 3, 6: 4 })[colorType];
  if (!width || !height || bitDepth !== 8 || !channels || interlace !== 0) throw new Error('Unsupported FastCheckIn logo PNG format');
  const stride = width * channels;
  const raw = inflateSync(Buffer.concat(idat));
  const pixels = Buffer.alloc(height * stride);
  let source = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[source++];
    const row = y * stride;
    for (let x = 0; x < stride; x++) {
      const value = raw[source++];
      const left = x >= channels ? pixels[row + x - channels] : 0;
      const up = y ? pixels[row - stride + x] : 0;
      const upperLeft = y && x >= channels ? pixels[row - stride + x - channels] : 0;
      let predictor = 0;
      if (filter === 1) predictor = left;
      else if (filter === 2) predictor = up;
      else if (filter === 3) predictor = Math.floor((left + up) / 2);
      else if (filter === 4) {
        const p = left + up - upperLeft;
        const a = Math.abs(p - left), b = Math.abs(p - up), c = Math.abs(p - upperLeft);
        predictor = a <= b && a <= c ? left : b <= c ? up : upperLeft;
      } else if (filter !== 0) throw new Error('Unsupported PNG filter');
      pixels[row + x] = (value + predictor) & 255;
    }
  }
  const rgb = Buffer.alloc(width * height * 3);
  for (let i = 0, j = 0; i < width * height; i++, j += channels) {
    const alpha = channels === 4 ? pixels[j + 3] / 255 : 1;
    for (let c = 0; c < 3; c++) rgb[i * 3 + c] = Math.round(pixels[j + c] * alpha + 255 * (1 - alpha));
  }
  return { width, height, rgb: deflateSync(rgb) };
};

const buildPdf = ({ businessName, qrMatrix, logo }) => {
  const commands = [];
  commands.push('1 1 1 rg 0 0 595.28 841.89 re f');
  commands.push(`${ORANGE} RG 3 w 28 28 539.28 785.89 re S`);
  const safeName = escapePdfText(businessName || 'Your property');
  const welcome = `WELCOME TO ${safeName}`;
  const welcomeSize = welcome.length > 42 ? 23 : welcome.length > 30 ? 27 : 34;
  const welcomeWidth = welcome.length * welcomeSize * 0.52;
  commands.push(pdfText(welcome, Math.max(36, (PAGE_W - welcomeWidth) / 2), 752, welcomeSize, 'F2', NAVY));
  commands.push(pdfText('SCAN TO CHECK IN', 160, 690, 28, 'F2', ORANGE));

  const quiet = 4;
  const count = qrMatrix.size + quiet * 2;
  const moduleSize = Math.min(5.1, 340 / count);
  const qrSize = count * moduleSize;
  const startX = (PAGE_W - qrSize) / 2;
  const startY = 330;
  commands.push('0.97 0.98 0.98 rg');
  commands.push(`${(startX - 14).toFixed(2)} ${(startY - 14).toFixed(2)} ${(qrSize + 28).toFixed(2)} ${(qrSize + 28).toFixed(2)} re f`);
  commands.push('0 0 0 rg');
  for (let row = 0; row < qrMatrix.size; row++) {
    for (let col = 0; col < qrMatrix.size; col++) {
      if (qrMatrix.get(row, col)) {
        const x = startX + (col + quiet) * moduleSize;
        const y = startY + (qrMatrix.size - 1 - row + quiet) * moduleSize;
        commands.push(`${x.toFixed(2)} ${y.toFixed(2)} ${moduleSize.toFixed(2)} ${moduleSize.toFixed(2)} re f`);
      }
    }
  }
  commands.push(pdfText('Open your camera and point it at the QR code', 82, 270, 15, 'F2', NAVY));
  commands.push(pdfText('No app required - Takes less than 1 minute', 105, 242, 13, 'F1', '0.35 0.40 0.44'));
  commands.push(pdfText('Powered by www.fastcheckin.co.za', 145, 112, 13, 'F2', NAVY));
  if (logo) commands.push('q 150 0 0 41 222.64 55 cm /Im1 Do Q');
  else commands.push(pdfText('FastCheckIn', 238, 68, 22, 'F2', ORANGE));
  const content = Buffer.from(commands.join('\n'), 'latin1');

  const objects = [];
  const add = (body) => { objects.push(Buffer.isBuffer(body) ? body : Buffer.from(body, 'latin1')); return objects.length; };
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> /XObject << /Im1 6 0 R >> >> /Contents 7 0 R >>');
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
  if (logo) {
    const imageStream = Buffer.concat([
      Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${logo.width} /Height ${logo.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${logo.rgb.length} >>\nstream\n`, 'latin1'),
      logo.rgb,
      Buffer.from('\nendstream', 'latin1')
    ]);
    add(imageStream);
  } else add('<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length 3 >>\nstream\n\xff\xff\xff\nendstream');
  add(Buffer.concat([Buffer.from(`<< /Length ${content.length} >>\nstream\n`, 'latin1'), content, Buffer.from('\nendstream', 'latin1')]));

  const header = Buffer.from('%PDF-1.4\n%âãÏÓ\n', 'latin1');
  const chunks = [header];
  const offsets = [0];
  let length = header.length;
  objects.forEach((object, index) => {
    offsets.push(length);
    const wrapped = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`, 'latin1'), object, Buffer.from('\nendobj\n', 'latin1')]);
    chunks.push(wrapped); length += wrapped.length;
  });
  const xrefOffset = length;
  const xref = ['xref', `0 ${objects.length + 1}`, '0000000000 65535 f '];
  for (let i = 1; i < offsets.length; i++) xref.push(`${String(offsets[i]).padStart(10, '0')} 00000 n `);
  chunks.push(Buffer.from(`${xref.join('\n')}\ntrailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`, 'latin1'));
  return Buffer.concat(chunks);
};

export async function fetchFastCheckInLogo(logoUrl) {
  const response = await fetch(logoUrl, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`FastCheckIn logo request failed (${response.status})`);
  return Buffer.from(await response.arrayBuffer());
}

export async function buildApplicationQrPoster({ businessName, checkInUrl, logoBytes }) {
  if (!checkInUrl || !/^https:\/\//i.test(checkInUrl)) throw new Error('A secure business check-in URL is required');
  if (!logoBytes) throw new Error('The official FastCheckIn logo is required to build the poster');
  const qr = QRCode.create(checkInUrl, { errorCorrectionLevel: 'H' });
  const logo = decodePngToRgb(logoBytes);
  return buildPdf({ businessName, qrMatrix: qr.modules, logo });
}
