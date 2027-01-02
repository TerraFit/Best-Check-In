const escapeHtml = (value = '') => String(value).replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[character]);

export function buildApplicationConfirmationEmail({
  recipientEmail,
  businessName,
  plan,
  billingLabel,
  priceLabel,
  setupUrl,
  logoCid = 'fastcheckin-logo',
  posterUrl
}) {
  const safeEmail = escapeHtml(recipientEmail || 'there');
  const safeName = escapeHtml(businessName || 'your property');
  const safePlan = escapeHtml(plan || 'selected package');
  const safeBilling = escapeHtml(billingLabel || 'Monthly billing');
  const safePrice = escapeHtml(priceLabel || 'As agreed');
  const safeSetupUrl = escapeHtml(setupUrl);
  const safePosterUrl = escapeHtml(posterUrl || 'https://fastcheckin.co.za');
  const subject = 'Your FastCheckIn application has been submitted';
  const preview = 'Your card has been validated and your application is now under review.';

  const html = `<!doctype html>
<html lang="en" dir="ltr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light">
  <title>${subject}</title>
</head>
<body lang="en" dir="ltr" style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,Helvetica,sans-serif;color:#263238">
  <div lang="en" dir="ltr" style="display:none;max-height:0;overflow:hidden;opacity:0">${preview}</div>
  <table lang="en" dir="ltr" role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f3f4f6;padding:28px 12px">
    <tr><td align="center">
      <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;background:#fff;border-radius:16px;overflow:hidden">
        <tr><td style="padding:22px 30px;background:#F26B21;text-align:center">
          <img src="cid:${logoCid}" width="230" alt="FastCheckIn — Hospitality, Connected" style="display:block;width:230px;max-width:100%;height:auto;margin:0 auto;border:0">
        </td></tr>
        <tr><td>
          <img src="https://images.unsplash.com/photo-1571896349842-33c89424de2d?auto=format&fit=crop&w=1200&q=82" width="600" alt="A welcoming hotel resort with a swimming pool" style="display:block;width:100%;max-width:600px;height:auto;border:0">
        </td></tr>
        <tr><td>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
            <tr>
              <td width="50%" valign="top"><img src="https://images.unsplash.com/photo-1414235077428-338989a2e8c0?auto=format&fit=crop&w=600&q=78" width="300" alt="Elegant hospitality dining" style="display:block;width:100%;height:auto;border:0"></td>
              <td width="50%" valign="top"><img src="https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?auto=format&fit=crop&w=600&q=78" width="300" alt="A welcoming restaurant interior" style="display:block;width:100%;height:auto;border:0"></td>
            </tr>
          </table>
        </td></tr>
        <tr><td style="padding:32px 34px 12px">
          <h1 style="margin:0 0 8px;color:#172b3a;font-size:27px;line-height:1.25">Application submitted</h1>
          <p style="margin:0 0 24px;color:#c66a20;font-size:16px;font-weight:bold">Hospitality, connected.</p>
          <p style="margin:0 0 16px;font-size:15px;line-height:1.65;color:#4b5563">Hello <strong style="color:#172b3a">${safeEmail}</strong>,</p>
          <p style="margin:0 0 22px;font-size:15px;line-height:1.65;color:#4b5563">Thank you. Your FastCheckIn application for <strong style="color:#172b3a">${safeName}</strong> has been received and your card has been validated successfully. <strong style="color:#172b3a">No amount has been debited.</strong></p>

          <h2 style="margin:24px 0 8px;color:#172b3a;font-size:18px">Application review</h2>
          <p style="margin:0 0 18px;font-size:16px;line-height:1.7;color:#4b5563">Our team will verify the information and supporting documents you submitted and will complete review and approval within <strong>48 business hours</strong>. You are responsible for ensuring that the information and documents supplied in your application are accurate and complete. FastCheckIn's role is to verify the submitted information.</p>

          <h2 style="margin:24px 0 8px;color:#172b3a;font-size:18px">Your subscription</h2>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f8fafc;border-radius:8px">
            <tr><td style="padding:15px 17px;font-size:16px;line-height:1.8;color:#4b5563">
              Package: <strong style="color:#172b3a">${safePlan}</strong><br>
              ${safeBilling}<br>
              Subscription fee: <strong style="color:#172b3a">${safePrice}</strong>
            </td></tr>
          </table>
          <p style="margin:14px 0 18px;font-size:16px;line-height:1.7;color:#4b5563">Your card validation authorises the selected subscription for future billing. No subscription amount is taken now. Your <strong>14-day free trial</strong> starts at 00:00 South African time on the day after your application is approved. We will remind you before the free trial ends. You may cancel your subscription at any time.</p>

          <h2 style="margin:24px 0 8px;color:#172b3a;font-size:18px">Set up your business dashboard</h2>
          <p style="margin:0 0 10px;font-size:16px;line-height:1.7;color:#4b5563">Create your password using the secure link below. You can then sign in and access your business dashboard while your application is under review. Live guest check-in will become available once your application is approved.</p>
          <table role="presentation" cellspacing="0" cellpadding="0" border="0" align="center" style="margin:24px auto 18px">
            <tr><td align="center" bgcolor="#c66a20" style="border-radius:7px">
              <a href="${safeSetupUrl}" style="display:inline-block;padding:15px 26px;color:#fff;font-size:15px;font-weight:bold;text-decoration:none;border-radius:7px">Set up your business account</a>
            </td></tr>
          </table>
          <p style="margin:0 0 16px;font-size:12px;line-height:1.6;color:#687782">This secure setup link expires in 7 days and can only be used once. If it expires, contact FastCheckIn support.</p>
          <p style="margin:0 0 18px;font-size:16px;line-height:1.7;color:#4b5563">We've attached your personalised A4 guest check-in poster as an HTML file. Open the attachment in a browser to print it or save it as a PDF. You can also <a href='${safePosterUrl}' style='color:#c66a20;font-weight:bold'>open your QR poster online</a>.</p>
          <p style="margin:0 0 18px;font-size:16px;line-height:1.7;color:#4b5563">Once your application is approved, we will email you confirmation and the instructions for getting started with live guest check-in.</p>
          <p style="margin:0;color:#172b3a;font-size:16px;font-weight:bold">FastCheckIn</p>
          <p style="margin:4px 0 0;font-size:13px"><a href="https://fastcheckin.co.za" style="color:#c66a20;text-decoration:none">Visit FastCheckIn at www.fastcheckin.co.za</a></p>
        </td></tr>
        <tr><td style="padding:0 34px 26px"><p style="margin:18px 0 0;border-top:1px solid #e5e7eb;padding-top:16px;color:#9ca3af;font-size:11px">© FastCheckIn · Hospitality, connected.</p></td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  const text = `Application submitted — FastCheckIn
Hospitality, connected.

Hello ${recipientEmail || 'there'},

Thank you. Your FastCheckIn application for ${businessName || 'your property'} has been received and your card has been validated successfully. No amount has been debited.

APPLICATION REVIEW
Our team will verify the information and supporting documents you submitted and will complete review and approval within 48 business hours. You are responsible for ensuring that the information and documents supplied in your application are accurate and complete. FastCheckIn's role is to verify the submitted information.

YOUR SUBSCRIPTION
Package: ${plan || 'selected package'}
${billingLabel || 'Monthly billing'}
Subscription fee: ${priceLabel || 'As agreed'}
Your card validation authorises the selected subscription for future billing. No subscription amount is taken now. Your 14-day free trial starts at 00:00 South African time on the day after your application is approved. We will remind you before the free trial ends. You may cancel your subscription at any time.

SET UP YOUR BUSINESS DASHBOARD
Create your password using this secure link:
${setupUrl}

You can then sign in and access your business dashboard while your application is under review. Live guest check-in will become available once your application is approved.
This secure setup link expires in 7 days and can only be used once. If it expires, contact FastCheckIn support.
Your personalised A4 guest check-in poster is attached as an HTML file. Open the attachment in a browser to print it or save it as a PDF. You can also open it online:
${posterUrl || 'https://fastcheckin.co.za'}
Once your application is approved, we will email you confirmation and the instructions for getting started with live guest check-in.

FastCheckIn
https://fastcheckin.co.za`;

  return { subject, html, text };
}
