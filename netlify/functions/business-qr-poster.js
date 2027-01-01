import { buildApplicationQrPosterHtml } from './lib/application-qr-poster-html.js';
const headers={'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
export const handler=async event=>{
 if(event.httpMethod!=='GET') return {statusCode:405,headers,body:'Method not allowed'};
 const businessId=String(event.queryStringParameters?.businessId||'');
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(businessId)) return {statusCode:400,headers,body:'A valid business ID is required.'};
 try {
  const url=process.env.SUPABASE_URL,key=process.env.SUPABASE_SERVICE_KEY;
  if(!url||!key) throw new Error('Server configuration error');
  const params=new URLSearchParams({id:'eq.'+businessId,select:'id,registered_name,legal_name,trading_name',limit:'1'});
  const response=await fetch(url+'/rest/v1/businesses?'+params,{headers:{apikey:key,Authorization:'Bearer '+key,Accept:'application/json'}});
  if(!response.ok) throw new Error('Business profile could not be loaded');
  const business=(await response.json())?.[0];
  if(!business) return {statusCode:404,headers,body:'Business not found.'};
  // The poster identifies the registered entity, not its trading/guest-facing name.
  const businessName=business.registered_name||business.legal_name||business.trading_name;
  if(!businessName) return {statusCode:422,headers,body:'The registered business name is missing from the business profile.'};
  const html=await buildApplicationQrPosterHtml({businessName,businessId});
  return {statusCode:200,headers,body:html};
 } catch(error) {console.error('[business-qr-poster] Failed to render poster:',error?.message||error);return {statusCode:500,headers,body:'Could not generate the guest check-in poster. Please try again.'};}
};