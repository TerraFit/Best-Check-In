// src/components/billing/SubscriptionStatus.tsx
import { useState, useEffect } from 'react';
import { t } from '../../i18n';
import { getAuthHeader } from '../../utils/auth';

interface SubscriptionStatusProps {
  businessId: string;
}

interface StatusData {
  status: string;
  message: string;
  charge: number;
  plan: string;
  validUntil?: Date | string | null;
  recoveryDaysRemaining?: number | null;
  paymentLastError?: string | null;
  autoRenewEnabled?: boolean;
  subscriptionCancelledAt?: string | null;
  cancellationEffectiveAt?: string | null;
  applicationPending?: boolean;
}

export default function SubscriptionStatus({ businessId }: SubscriptionStatusProps) {
  const [status, setStatus] = useState<StatusData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchStatus();
  }, [businessId]);

  const fetchStatus = async () => {
    try {
      const response = await fetch(`/.netlify/functions/get-subscription-status?businessId=${encodeURIComponent(businessId)}`, {
        headers: { ...getAuthHeader() }
      });
      const data = await response.json();
      setStatus(data);
    } catch (error) {
      console.error('Error fetching subscription status:', error);
    } finally {
      setLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="animate-pulse space-y-4">
        <div className="h-8 bg-gray-200 rounded w-1/3"></div>
        <div className="h-20 bg-gray-100 rounded"></div>
      </div>
    );
  }

  if (!status) return null;

  const isComplimentary = status.status === 'complimentary';
  const isOnTrial = status.status === 'trial';
  const isExpired = status.status === 'expired';
  const isCheckinOnly = ['checkin_only', 'past_due'].includes(status.status);
  const isRestricted = status.status === 'restricted';
  const isPendingApplication = status.applicationPending === true || status.status === 'pending_approval';

  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
      <div className="px-6 py-4 border-b border-gray-200">
        <h3 className="text-lg font-semibold text-gray-900">{t('subscription_status_title')}</h3>
      </div>

      <div className="p-6 space-y-4">
        {/* {t('subscription_current_plan')} */}
        <div className="flex justify-between items-center">
          <span className="text-gray-600">{t('subscription_current_plan')}</span>
          <span className="font-semibold text-gray-900 capitalize">{status.plan}</span>
        </div>

        {/* Status */}
        <div className="flex justify-between items-center">
          <span className="text-gray-600">{t('subscription_status_label')}</span>
          <span className={`px-3 py-1 rounded-full text-sm font-medium ${
            isComplimentary ? 'bg-green-100 text-green-800' :
            isOnTrial ? 'bg-blue-100 text-blue-800' :
            isExpired || isRestricted ? 'bg-red-100 text-red-800' :
            isCheckinOnly ? 'bg-amber-100 text-amber-800' :
            'bg-gray-100 text-gray-800'
          }`}>
            {isComplimentary && '✨ Complimentary Access'}
            {isOnTrial && '⏳ Free Trial'}
            {isExpired && '⚠️ Expired'}
            {isCheckinOnly && '⚠️ Restricted access · check-in available'}
            {isRestricted && '⛔ Check-in paused'}
            {isPendingApplication && 'Pending approval'}
            {!isPendingApplication && !isComplimentary && !isOnTrial && !isExpired && !isCheckinOnly && !isRestricted && 'Active'}
          </span>
        </div>

        {/* {t('subscription_monthly_charge')} */}
        <div className="flex justify-between items-center">
          <span className="text-gray-600">{t('subscription_monthly_charge')}</span>
          <span className={`font-bold ${isComplimentary || isOnTrial ? 'text-green-600' : 'text-gray-900'}`}>
            {isComplimentary || isOnTrial ? 'R0.00' : `R${status.charge.toFixed(2)}`}
          </span>
        </div>

        {/* {t('subscription_valid_until')} */}
        {status.validUntil && (
          <div className="flex justify-between items-center">
            <span className="text-gray-600">{t('subscription_valid_until')}</span>
            <span className="text-gray-900">
              {new Date(status.validUntil).toLocaleDateString('en-ZA', {
                year: 'numeric',
                month: 'long',
                day: 'numeric'
              })}
            </span>
          </div>
        )}

        {/* Status Message */}
        {status.message && (
          <div className={`p-3 rounded-lg text-sm ${
            isComplimentary ? 'bg-green-50 text-green-800' :
            isOnTrial ? 'bg-blue-50 text-blue-800' :
            isExpired ? 'bg-red-50 text-red-800' :
            'bg-gray-50 text-gray-700'
          }`}>
            {status.message}
          </div>
        )}

        {isCheckinOnly && (
          <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-sm text-amber-900">
            Guest check-in and the dashboard overview remain available for {status.recoveryDaysRemaining ?? 'the'} remaining days of the 30-day recovery period. Operational features are restricted.
            {status.paymentLastError && <p className="mt-2 text-xs">Payment response: {status.paymentLastError}</p>}
          </div>
        )}

        {isRestricted && (
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-900">
            The 30-day recovery period has ended. New guest check-ins are paused, but the dashboard overview and existing records remain available.
            {status.paymentLastError && <p className="mt-2 text-xs">Payment response: {status.paymentLastError}</p>}
          </div>
        )}

        {status.autoRenewEnabled === false && status.subscriptionCancelledAt && (
          <div className="p-3 rounded-lg bg-gray-50 border border-gray-200 text-sm text-gray-700">
            {isPendingApplication
              ? 'Automatic renewal is disabled for this pending application. It remains under review, but approval requires fresh recurring-billing consent and card validation. Contact FastCheckIn to resume the application.'
              : `Automatic renewal is cancelled. Current access continues until ${status.cancellationEffectiveAt ? new Date(status.cancellationEffectiveAt).toLocaleDateString('en-ZA') : 'the end of the current trial or paid period'}.`}
          </div>
        )}

        {/* Auto-renewal notice */}
        {isComplimentary && status.validUntil && (
          <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-800">
            ⚡ Your subscription will automatically revert to the standard {status.plan} plan pricing when this complimentary period ends.
          </div>
        )}

        {isComplimentary && !status.validUntil && (
          <div className="p-3 bg-green-50 border border-green-200 rounded-lg text-sm text-green-800">
            ✨ Lifetime complimentary access - no charges will ever apply.
          </div>
        )}
      </div>
    </div>
  );
}
