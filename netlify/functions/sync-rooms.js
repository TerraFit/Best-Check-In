// netlify/functions/sync-rooms.js
// Create sequential rooms up to totalRooms.
// NEVER auto-delete. Excess rooms require confirmDeactivate to set active=false.
// Auth: Bearer JWT required; businessId must match token business_id (tenant isolation)

import auth from './_auth.cjs';
import { assertSubscriptionAccess } from './lib/subscriptionAccess.js';

const { requireBusinessActor, requireBusinessPermission, resolveTenant, authFailure } = auth;

export const handler = async (event) => {
  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  };

  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers, body: '' };
  if (event.httpMethod !== 'POST') return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method Not Allowed' }) };

  try {
    const actor = requireBusinessActor(event);
    if (!actor.ok) return authFailure(actor, headers);
    if (!requireBusinessPermission(actor.principal, 'canApproveRoomChanges')) {
      return authFailure({ status: 403, error: 'Missing permission: canApproveRoomChanges' }, headers);
    }

    let body;
    try {
      body = JSON.parse(event.body || '{}');
    } catch {
      return { statusCode: 400, headers, body: JSON.stringify({ error: 'Request body must be valid JSON' }) };
    }

    const { businessId: requestedBusinessId, totalRooms, confirmDeactivate } = body;
    if (!requestedBusinessId || totalRooms === undefined || totalRooms === null) {
      return { statusCode: 400, headers, body: JSON.stringify({ error: 'businessId and totalRooms are required' }) };
    }

    const tenant = resolveTenant(actor.principal, requestedBusinessId);
    if (!tenant.ok) return authFailure(tenant, headers);
    const businessId = tenant.businessId;
    const subscriptionDenied = await assertSubscriptionAccess(businessId, 'room_management');
    if (subscriptionDenied) return { statusCode: subscriptionDenied.statusCode, headers, body: JSON.stringify(subscriptionDenied.body) };

    const target = Number(totalRooms);
    if (!Number.isInteger(target) || target < 0) {
      return { statusCode: 400, headers, body: JSON.stringify({ error: 'totalRooms must be a non-negative integer' }) };
    }

    const supabaseUrl = process.env.SUPABASE_URL;
    const supabaseKey = process.env.SUPABASE_SERVICE_KEY;
    if (!supabaseUrl || !supabaseKey) return { statusCode: 500, headers, body: JSON.stringify({ error: 'Server configuration error' }) };

    const businessQuery = `${supabaseUrl}/rest/v1/businesses?id=eq.${encodeURIComponent(businessId)}&select=id,max_rooms`;
    const businessRes = await fetch(businessQuery, {
      headers: { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}`, Accept: 'application/json' },
    });
    if (!businessRes.ok) {
      console.error('sync-rooms business license lookup error:', businessRes.status);
      return { statusCode: 502, headers, body: JSON.stringify({ error: 'Failed to load room license', code: 'ROOM_LICENSE_LOOKUP_FAILED' }) };
    }

    const businesses = await businessRes.json();
    const business = Array.isArray(businesses) ? businesses[0] : null;
    if (!business || business.id !== businessId) {
      return { statusCode: 404, headers, body: JSON.stringify({ error: 'Business not found' }) };
    }

    const maxRooms = business.max_rooms === null || business.max_rooms === undefined ? null : Number(business.max_rooms);
    if (maxRooms !== null && (!Number.isInteger(maxRooms) || maxRooms < 0)) {
      console.error('sync-rooms invalid max_rooms for business:', businessId);
      return { statusCode: 500, headers, body: JSON.stringify({ error: 'Invalid room license configuration', code: 'ROOM_LICENSE_INVALID' }) };
    }
    if (maxRooms !== null && target > maxRooms) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({
          error: 'Room limit reached. Upgrade your plan to add more rooms.',
          code: 'ROOM_LIMIT_REACHED',
          totalRooms: target,
          maxRooms,
        }),
      };
    }

    const restHeaders = {
      apikey: supabaseKey,
      Authorization: `Bearer ${supabaseKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Prefer: 'return=representation',
    };
    const encodedBusinessId = encodeURIComponent(businessId);
    const roomQuery = `${supabaseUrl}/rest/v1/rooms?business_id=eq.${encodedBusinessId}&order=room_number.asc`;

    const existingRes = await fetch(roomQuery, {
      headers: { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}`, Accept: 'application/json' },
    });
    if (!existingRes.ok) {
      console.error('sync-rooms existing lookup error:', existingRes.status);
      return { statusCode: existingRes.status, headers, body: JSON.stringify({ error: 'Failed to load rooms' }) };
    }

    const existing = await existingRes.json();
    const byNumber = new Map(existing.map((r) => [r.room_number, r]));
    const shortBiz = String(businessId).replace(/-/g, '').slice(0, 8).toUpperCase();
    let created = 0;
    const existingCount = existing.length;

    for (let n = 1; n <= target; n++) {
      if (byNumber.has(n)) {
        const room = byNumber.get(n);
        if (room.active === false) {
          await fetch(`${supabaseUrl}/rest/v1/rooms?id=eq.${encodeURIComponent(room.id)}&business_id=eq.${encodedBusinessId}`, {
            method: 'PATCH', headers: restHeaders,
            body: JSON.stringify({ active: true, updated_at: new Date().toISOString() }),
          });
        }
        continue;
      }

      const roomCode = `R-${shortBiz}-${String(n).padStart(3, '0')}`;
      const insertRes = await fetch(`${supabaseUrl}/rest/v1/rooms`, {
        method: 'POST', headers: restHeaders,
        body: JSON.stringify([{
          business_id: businessId, room_number: n, room_code: roomCode, room_name: null,
          room_type: 'Standard', availability_status: 'available', occupancy_status: 'vacant',
          housekeeping_status: 'clean', room_condition: 'good', cleaning_priority: 'standard',
          active: true, sort_order: n, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
        }]),
      });

      if (insertRes.ok) {
        created++;
        const inserted = await insertRes.json();
        const newRoom = inserted[0];
        if (newRoom?.id) {
          await fetch(`${supabaseUrl}/rest/v1/room_events`, {
            method: 'POST',
            headers: { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify([{
              business_id: businessId, room_id: newRoom.id, event_type: 'room_created', source: 'system', severity: 'info',
              details: { room_number: n, room_code: roomCode },
            }]),
          }).catch(() => {});
        }
      } else {
        console.error('Failed to create room', n);
        return { statusCode: insertRes.status, headers, body: JSON.stringify({ error: 'Failed to create room' }) };
      }
    }

    const excess = existing.filter((r) => r.room_number > target && r.active !== false);
    if (excess.length > 0 && !confirmDeactivate) {
      const refreshed = await fetch(roomQuery, {
        headers: { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}`, Accept: 'application/json' },
      });
      const rooms = refreshed.ok ? await refreshed.json() : existing;
      return {
        statusCode: 200, headers,
        body: JSON.stringify({ success: true, created, existing: existingCount, deactivated: 0, requiresConfirmation: true, excessRooms: excess, rooms,
          message: `${excess.length} room(s) are above the new total. Confirm deactivation — rooms are never deleted automatically.` }),
      };
    }

    let deactivated = 0;
    if (excess.length > 0 && confirmDeactivate) {
      for (const room of excess) {
        const patchRes = await fetch(`${supabaseUrl}/rest/v1/rooms?id=eq.${encodeURIComponent(room.id)}&business_id=eq.${encodedBusinessId}`, {
          method: 'PATCH', headers: restHeaders,
          body: JSON.stringify({ active: false, availability_status: 'unavailable', updated_at: new Date().toISOString() }),
        });
        if (patchRes.ok) {
          deactivated++;
          await fetch(`${supabaseUrl}/rest/v1/room_events`, {
            method: 'POST',
            headers: { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify([{
              business_id: businessId, room_id: room.id, event_type: 'room_deactivated', source: 'staff', severity: 'warning',
              details: { reason: 'total_rooms_reduced', room_number: room.room_number },
            }]),
          }).catch(() => {});
        }
      }
    }

    const finalRes = await fetch(roomQuery, {
      headers: { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}`, Accept: 'application/json' },
    });
    const rooms = finalRes.ok ? await finalRes.json() : [];
    return { statusCode: 200, headers, body: JSON.stringify({ success: true, created, existing: existingCount, deactivated, requiresConfirmation: false, rooms }) };
  } catch (error) {
    console.error('sync-rooms fatal:', error);
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'Failed to sync rooms' }) };
  }
};