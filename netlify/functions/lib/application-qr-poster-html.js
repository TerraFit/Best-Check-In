import QRCode from 'qrcode';

const escapeHtml = (value = '') => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export async function buildApplicationQrPosterHtml({businessName,businessId}) {
 if(!businessId) throw new Error('A business ID is required');
 const name=String(businessName||'').trim();
 if(!name) throw new Error('A registered business name is required');
 const url='https://fastcheckin.co.za/checkin/'+encodeURIComponent(businessId);
 const qr=await QRCode.toString(url,{type:'svg',errorCorrectionLevel:'Q',margin:2,width:256,color:{dark:'#000000',light:'#FFFFFF'}});
 const size=Math.max(11,Math.min(32,520/Math.max(name.length*.58,1)));
 return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+escapeHtml(name)+' – FastCheckIn Guest Check-in</title><style>'+
 '@import url(https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;700&display=swap);@page{size:A4 portrait;margin:0}*{box-sizing:border-box}html,body{margin:0;padding:0;background:#e9edf1;color:#132B45;font-family:Poppins,Arial,sans-serif}'+
 '.poster{position:relative;width:210mm;height:297mm;margin:0 auto;background:#fff;overflow:hidden;print-color-adjust:exact;-webkit-print-color-adjust:exact}'+
 '.header{position:absolute;top:0;left:0;width:210mm;height:70.55mm;background:#F26B21;display:flex;align-items:center;justify-content:center}.brand-lockup{position:relative;width:160mm;max-width:86%;height:46mm}.brand-logo{position:absolute;top:0;left:0;display:block;width:100%;height:auto;max-height:46mm;object-fit:contain}.brand-tagline{position:absolute;top:30mm;left:43mm;width:115mm;height:7mm;background:#F26B21;color:#fff;text-align:center;font-size:17pt;line-height:1.1;font-style:italic;font-weight:400;white-space:nowrap}'+
 '.welcome{position:absolute;top:82mm;width:100%;text-align:center;font-size:11.25pt;color:#667385}.business{position:absolute;top:91mm;width:100%;padding:0 7mm;text-align:center;color:#132B45;font-size:'+size+'pt;line-height:1.1;font-weight:700;white-space:nowrap;overflow:hidden}'+
 '.scan{position:absolute;top:106mm;width:100%;text-align:center;color:#F26B21;font-size:15.75pt;letter-spacing:1.5px;font-weight:700}'+
 '.qr-frame{position:absolute;left:55.85mm;top:125.6mm;width:98.8mm;height:98.8mm;border:1.5px solid #DCE1E8;border-radius:6.35mm;display:flex;align-items:center;justify-content:center;background:#fff}.qr{width:90.3mm;height:90.3mm;display:block}'+
 '.instruction{position:absolute;top:234.6mm;width:100%;text-align:center;font-size:10.5pt;color:#132B45;font-weight:500}.subinstruction{position:absolute;top:242.7mm;width:100%;text-align:center;font-size:8.625pt;color:#667385}'+
 '.footer{position:absolute;left:0;top:263.3mm;width:100%;height:33.7mm;background:#F5F6F8;text-align:center}.powered{position:absolute;top:11.5mm;width:100%;font-size:7.875pt;line-height:1.25;color:#667385}.website{position:absolute;top:18.8mm;left:0;display:block;width:100%;padding:0 2mm;font-size:11.25pt;line-height:1.35;color:#132B45;font-weight:700;text-decoration:none;white-space:nowrap;overflow:visible}'+
 '.print-action{display:block;margin:18px auto;padding:12px 20px;border:0;border-radius:8px;background:#F26B21;color:#fff;font:600 15px Arial,sans-serif;cursor:pointer}@media print{html,body{width:210mm;height:297mm;background:#fff}.poster{margin:0;box-shadow:none}.print-action{display:none}}@media screen{.poster{box-shadow:0 4px 24px rgba(19,43,69,.16)}}'+
 '</style></head><body><button class="print-action" onclick="window.print()">Print / Save as PDF</button><main class="poster" aria-label="A4 guest check-in poster">'+
 '<header class="header"><div class="brand-lockup"><img class="brand-logo" src="/fastcheckin-logo.png" alt="FastCheckIn"><div class="brand-tagline">Hospitality, Connected</div></div></header><div class="welcome">Welcome to</div><div class="business">'+escapeHtml(name)+'</div><div class="scan">SCAN TO CHECK IN</div>'+
 '<div class="qr-frame">'+qr.replace('<svg ','<svg class="qr" role="img" aria-label="Guest check-in QR code" ')+'</div><div class="instruction">Open your camera and point it at the QR code</div><div class="subinstruction">No app required&nbsp;&nbsp;•&nbsp;&nbsp;Takes less than 1 minute</div>'+
 '<footer class="footer"><div class="powered">Powered by FastCheckIn</div><a class="website" href="https://www.fastcheckin.co.za">www.fastcheckin.co.za</a></footer></main></body></html>';
}