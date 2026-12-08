/**
 * Backend feature access — authoritative commercial gates.
 * Mirror of src/services/featureAccessService.ts logic.
 */

import {
  normalizePlanId,
  planSatisfies,
  recommendUpgrade,
  getPackage,
  getPlanPricing,
} from './packages.js';
import { supabaseFetch } from './supabase-rest.js';
import { getFeature } from './featureRegistry.js';
import { getFeatureFlag } from './featureFlags.js';

export function buildAccessResult({
  allowed,
  featureId,
  currentPackage,
  requiredPackage,
  reason,
  visibility,
  feature,
}) {
  const recommendedPackage = allowed
    ? currentPackage
    : recommendUpgrade(currentPackage, requiredPackage);
  return {
    allowed,
    featureId,
    currentPackage: normalizePlanId(currentPackage),
    requiredPackage: normalizePlanId(requiredPackage),
    recommendedPackage: normalizePlanId(recommendedPackage),
    reason,
    visibility: visibility || feature?.visibility || 'locked',
    upsellMessage: feature?.upsellMessage || '',
    businessBenefit: feature?.businessBenefit || '',
    customerBenefit: feature?.customerBenefit || '',
    featureName: feature?.name || featureId,
  };
}

/**
 * Pure check given an already-resolved effective plan.
 */
export function checkFeatureAccess(featureId, effectivePlan, options = {}) {
  const feature = getFeature(featureId);
  const currentPackage = normalizePlanId(effectivePlan);

  if (!feature) {
    return buildAccessResult({
      allowed: false,
      featureId,
      currentPackage,
      requiredPackage: 'enterprise',
      reason: 'Unknown feature',
      visibility: 'internal',
      feature: null,
    });
  }

  if (feature.deprecated) {
    return buildAccessResult({
      allowed: false,
      featureId,
      currentPackage,
      requiredPackage: feature.minimumPackage,
      reason: `Feature deprecated since ${feature.deprecated}`,
      visibility: 'deprecated',
      feature,
    });
  }

  const flag = getFeatureFlag(featureId);
  if (flag?.forceDisabled || flag?.enabled === false) {
    return buildAccessResult({
      allowed: false,
      featureId,
      currentPackage,
      requiredPackage: feature.minimumPackage,
      reason: 'Feature disabled by flag',
      visibility: feature.visibility,
      feature,
    });
  }

  if (flag?.forceEnabled) {
    return buildAccessResult({
      allowed: true,
      featureId,
      currentPackage,
      requiredPackage: feature.minimumPackage,
      reason: 'Allowed by feature flag',
      visibility: feature.visibility,
      feature,
    });
  }

  const requiredPackage = normalizePlanId(
    flag?.overrideMinimumPackage || feature.minimumPackage
  );

  if (options.temporaryUnlocks?.includes?.(featureId)) {
    return buildAccessResult({
      allowed: true,
      featureId,
      currentPackage,
      requiredPackage,
      reason: 'Temporary unlock',
      visibility: feature.visibility,
      feature,
    });
  }

  const allowed = planSatisfies(currentPackage, requiredPackage);
  return buildAccessResult({
    allowed,
    featureId,
    currentPackage,
    requiredPackage,
    reason: allowed
      ? 'Package allows feature'
      : `Requires ${getPackage(requiredPackage).name} or higher`,
    visibility: feature.visibility,
    feature,
  });
}

export function getAnalyticsLimits(effectivePlan) {
  const plan = normalizePlanId(effectivePlan);
  return {
    subscriptionTier: plan === 'enterprise' ? 'business' : plan,
    canViewCountries: planSatisfies(plan, 'growth'),
    canViewRegions: planSatisfies(plan, 'pro'),
    canViewCities: planSatisfies(plan, 'business'),
    maxDrillLevel: planSatisfies(plan, 'business')
      ? 'cities'
      : planSatisfies(plan, 'pro')
        ? 'regions'
        : planSatisfies(plan, 'growth')
          ? 'countries'
          : 'continents',
    maxStaff: getPackage(plan).maxStaff,
  };
}

/**
 * Resolve effective plan via Supabase REST (no supabase-js / Realtime).
 * First argument is ignored (kept for call-site compatibility).
 * Package SSOT: current_plan → subscription_tier (no businesses.plan column).
 */
export async function resolveEffectivePlan(_supabaseIgnored, businessId) {
  const id = businessId || _supabaseIgnored;
  if (!id || typeof id !== 'string') {
    return {
      effectivePlan: 'starter',
      status: 'unknown',
      business: null,
      error: 'Business ID required',
    };
  }

  let business = null;
  try {
    const rows = await supabaseFetch(
      `businesses?id=eq.${encodeURIComponent(id)}&select=id,subscription_tier,current_plan,subscription_status,trial_start,trial_end,billing_cycle,max_rooms,total_rooms,payment_status,payment_method,payment_due_date,next_billing_date,payment_grace_ends_at,payment_restricted_at,payment_failure_count,payment_last_error,auto_renew_enabled,recurring_consent_at,subscription_cancelled_at,subscription_cancellation_reason,subscription_end,current_period_end&limit=1`
    );
    business = rows?.[0] || null;
  } catch (err) {
    return {
      effectivePlan: 'starter',
      status: 'unknown',
      business: null,
      error: err?.message || 'Business not found',
    };
  }

  if (!business) {
    return {
      effectivePlan: 'starter',
      status: 'unknown',
      business: null,
      error: 'Business not found',
    };
  }

  let entitlements = [];
  try {
    const now = new Date().toISOString();
    const rows = await supabaseFetch(
      `entitlements?business_id=eq.${encodeURIComponent(id)}&is_active=eq.true&select=*`
    );
    entitlements = (rows || []).filter((e) => {
      if (e.lifetime) return true;
      if (e.starts_at && e.starts_at > now) return false;
      if (e.ends_at && e.ends_at < now) return false;
      return true;
    });
  } catch {
    entitlements = [];
  }

  const complimentary = entitlements.find((e) => e.type === 'complimentary_plan');
  if (complimentary?.complimentary_plan) {
    return {
      effectivePlan: normalizePlanId(complimentary.complimentary_plan),
      status: 'complimentary',
      business,
      entitlements,
    };
  }

  const trial = entitlements.find((e) => e.type === 'trial');
  if (trial || business.subscription_status === 'trial') {
    return {
      effectivePlan: normalizePlanId(
        business.current_plan || business.subscription_tier || 'starter'
      ),
      status: 'trial',
      business,
      entitlements,
    };
  }

  return {
    effectivePlan: normalizePlanId(
      business.current_plan || business.subscription_tier || 'starter'
    ),
    status: business.subscription_status || 'active',
    business,
    entitlements,
  };
}

/**
 * Assert feature for a business; returns null if allowed, or an HTTP response body object.
 */
export async function assertFeatureAccess(supabase, businessId, featureId) {
  const resolved = await resolveEffectivePlan(supabase, businessId);
  if (resolved.error && !resolved.business) {
    return {
      statusCode: 404,
      body: { error: resolved.error || 'Business not found', code: 'BUSINESS_NOT_FOUND' },
    };
  }
  const subscriptionStatus = String(resolved.business.subscription_status || '').toLowerCase();
  if (['checkin_only', 'past_due', 'restricted'].includes(subscriptionStatus)) {
    return {
      statusCode: 403,
      body: {
        error: subscriptionStatus === 'restricted'
          ? 'The 60-day recovery period has ended. This feature is unavailable until billing is restored.'
          : 'This feature is temporarily unavailable during the 60-day restricted-access period.',
        code: 'SUBSCRIPTION_RESTRICTED',
        subscriptionStatus,
        paymentGraceEndsAt: resolved.business.payment_grace_ends_at || null,
      },
    };
  }

  const access = checkFeatureAccess(featureId, resolved.effectivePlan);
  if (access.allowed) return null;
  return {
    statusCode: 403,
    body: {
      error: access.reason,
      code: 'UPGRADE_REQUIRED',
      featureId: access.featureId,
      requiredPackage: access.requiredPackage,
      recommendedPackage: access.recommendedPackage,
      currentPackage: access.currentPackage,
      upsellMessage: access.upsellMessage,
    },
  };
}

/** @deprecated Prefer supabaseFetch from supabase-rest.js — avoids Realtime/WebSocket on Netlify. */
export function createSupabaseServiceClient() {
  throw new Error(
    'createSupabaseServiceClient is disabled on Netlify Node 20; use supabaseFetch from lib/supabase-rest.js'
  );
}

export { getPlanPricing, normalizePlanId, getPackage, planSatisfies, recommendUpgrade };