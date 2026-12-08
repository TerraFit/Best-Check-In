import auth from './_auth.cjs';
import { resolvePermissions } from './_rbac.js';
import { supabaseFetch } from './lib/supabase-rest.js';

const { requireBusinessActor, resolveTenant, authFailure } = auth;
const headers={'Content-Type':'application/json','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Content-Type, Authorization','Access-Control-Allow-Methods':'GET, OPTIONS'};
const response=(statusCode,body)=>({statusCode,headers,body:JSON.stringify(body)});
function todayInSouthAfrica(){return new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Johannesburg',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());}
function projectGuest(guest,permissions){
  const projected={id:guest.id,guest_name:guest.guest_name||'',guest_country:guest.guest_country||'',check_in_date:guest.check_in_date||null,check_out_date:guest.check_out_date||null,status:guest.status||null,room_id:guest.room_id||null,room_number:guest.room_number||null,room_name:guest.room_name||null};
  if(permissions.has('canViewGuestPhone'))projected.guest_phone=guest.guest_phone||'';
  return projected;
}
export const handler=async(event)=>{
  if(event.httpMethod==='OPTIONS')return{statusCode:204,headers,body:''};
  if(event.httpMethod!=='GET')return response(405,{error:'Method not allowed'});
  const authResult=requireBusinessActor(event);
  if(!authResult.ok)return authFailure(authResult,headers);
  if(authResult.principal.actorType!=='employee')return authFailure({status:403,error:'Employee authorization required'},headers);
  const permissions=resolvePermissions(authResult.principal);
  if(!permissions.has('canViewGuestOverview'))return authFailure({status:403,error:'Missing permission: canViewGuestOverview'},headers);
  const requestedBusinessId=event.queryStringParameters?.businessId||null;
  const tenant=resolveTenant(authResult.principal,requestedBusinessId);
  if(!tenant.ok)return authFailure(tenant,headers);
  const businessId=tenant.businessId;
  const employeeId=authResult.principal.employeeId;
  if(!employeeId)return authFailure({status:403,error:'Employee authorization required'},headers);
  const supabaseUrl=process.env.SUPABASE_URL,serviceKey=process.env.SUPABASE_SERVICE_KEY;
  if(!supabaseUrl||!serviceKey)return response(500,{error:'Server configuration error'});
  const today=todayInSouthAfrica(),read={apikey:serviceKey,Authorization:`Bearer ${serviceKey}`};
  let subscriptionStatus = 'active';
  try {
    const businessRows = await supabaseFetch(`businesses?id=eq.${encodeURIComponent(businessId)}&select=id,subscription_status&limit=1`);
    subscriptionStatus = String(businessRows?.[0]?.subscription_status || 'active').toLowerCase();
  } catch (error) {
    console.error('get-employee-overview subscription lookup failed:', error?.message || error);
    return response(503,{error:'Subscription access could not be verified'});
  }
  const restrictedMode = ['checkin_only','past_due','restricted'].includes(subscriptionStatus);
  const fields=restrictedMode
    ? 'id,guest_name,guest_country,check_in_date,check_out_date,status,room_id,room_number,room_name'
    : 'id,guest_name,guest_phone,guest_country,check_in_date,check_out_date,status,room_id,room_number,room_name';
  const base=`${supabaseUrl}/rest/v1/bookings?business_id=eq.${encodeURIComponent(businessId)}&select=${fields}&order=check_in_date.asc`;
  const restrictionsFields='booking_id,vegetarian,vegan,pescatarian,halal,kosher,gluten_free,lactose_free,nut_allergy,seafood_allergy,diabetic,no_pork,other,other_text,carnivore';
  try{
    const [a,d,s]=await Promise.all([
      fetch(`${base}&check_in_date=eq.${encodeURIComponent(today)}`,{headers:read}),
      fetch(`${base}&check_out_date=eq.${encodeURIComponent(today)}`,{headers:read}),
      fetch(`${base}&check_in_date=lt.${encodeURIComponent(today)}&check_out_date=gt.${encodeURIComponent(today)}&status=eq.checked_in`,{headers:read}),
    ]);
    for(const r of [a,d,s])if(!r.ok)throw new Error(`Bookings query failed with HTTP ${r.status}`);
    const [rawArrivals,rawDepartures,rawStayovers]=await Promise.all([a.json(),d.json(),s.json()]);
    const guests=[...(rawArrivals||[]),...(rawStayovers||[]),...(rawDepartures||[])];
    const bookingIds=[...new Set(guests.map(g=>g.id).filter(Boolean))];
    let restrictions=[];
    const canShowRestrictionIndicator = restrictedMode || permissions.has('canViewGuestFoodRestrictions');
    if(bookingIds.length&&canShowRestrictionIndicator){
      const filter=bookingIds.join(',');
      const selectedRestrictionFields = restrictedMode ? 'booking_id' : restrictionsFields;
      const r=await fetch(`${supabaseUrl}/rest/v1/booking_food_restrictions?booking_id=in.(${encodeURIComponent(filter)})&select=${selectedRestrictionFields}`,{headers:read});
      if(!r.ok)throw new Error(`Food restrictions query failed with HTTP ${r.status}`);
      restrictions=await r.json();
    }
    const restrictionsByBooking=new Map((restrictions||[]).map(r=>[r.booking_id,r]));
    const project=(guest)=>{
      const out=projectGuest(guest,permissions);
      if(restrictedMode) delete out.guest_phone;
      const restriction=restrictionsByBooking.get(guest.id)||null;
      if(canShowRestrictionIndicator) out.has_food_restrictions=Boolean(restriction);
      if(permissions.has('canViewGuestFoodRestrictions')&&!restrictedMode) out.food_restrictions=restriction;
      return out;
    };
    return response(200,{success:true,date:today,subscriptionStatus,restrictedMode,capabilities:{guestOverview:true,guestPhone:permissions.has('canViewGuestPhone'),foodRestrictions:permissions.has('canViewGuestFoodRestrictions')&&!restrictedMode,foodRestrictionIndicator:canShowRestrictionIndicator,guestCheckIn:subscriptionStatus!=='restricted'&&permissions.has('canCheckGuestsIn'),frontDeskActions:!restrictedMode&&permissions.has('canCheckGuestsIn')&&permissions.has('canAllocateRooms')},arrivals:(rawArrivals||[]).map(project),stayovers:(rawStayovers||[]).map(project),departures:(rawDepartures||[]).map(project)});
  }catch(error){console.error('get-employee-overview error:',error);return response(500,{error:'Unable to load employee overview'});}
};
