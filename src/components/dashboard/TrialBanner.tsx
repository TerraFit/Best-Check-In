import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { getAuthHeader } from '../../utils/auth';

interface TrialBannerProps {
  subscriptionStatus: string | null;
  trialDaysLeft: number | null;
  trialEnd?: string | null;
}

export function TrialBanner({ subscriptionStatus, trialDaysLeft, trialEnd }: TrialBannerProps) {
  const navigate = useNavigate();
  const { getBusinessId } = useAuth();
  const [remote, setRemote] = useState<{ status?: string; trialEnd?: string | null; daysLeft?: number | null }>({});

  useEffect(() => {
    if (subscriptionStatus && trialDaysLeft !== null && trialEnd) return;
    const businessId = getBusinessId();
    if (!businessId) return;
    let cancelled = false;
    fetch(`/.netlify/functions/get-subscription-status?businessId=${encodeURIComponent(businessId)}`, { headers: getAuthHeader() })
      .then((response) => response.ok ? response.json() : null)
      .then((data) => {
        if (cancelled || !data) return;
        const end = data.validUntil ? new Date(data.validUntil) : null;
        const days = end ? Math.max(0, Math.ceil((end.getTime() - Date.now()) / (24 * 60 * 60 * 1000))) : null;
        setRemote({ status: data.status, trialEnd: data.validUntil, daysLeft: days });
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [subscriptionStatus, trialDaysLeft, trialEnd, getBusinessId]);

  const status = subscriptionStatus || remote.status || '';
  const daysLeft = trialDaysLeft ?? remote.daysLeft ?? null;
  const end = trialEnd || remote.trialEnd || null;

  if (status === 'restricted') {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-4">
        <div className="rounded-lg border-l-4 border-red-500 bg-red-50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-semibold text-red-900">Your 60-day recovery period has ended.</p>
              <p className="mt-1 text-sm text-red-800">New guest check-ins are paused. Your dashboard overview remains available and your records are retained. Restore billing to resume guest check-in and full operations.</p>
            </div>
            <button onClick={() => navigate('/business/billing')} className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700">Restore access →</button>
          </div>
        </div>
      </div>
    );
  }

  if (status === 'checkin_only' || status === 'past_due') {
    const recoveryEnd = end ? new Date(end) : null;
    const recoveryDays = recoveryEnd ? Math.max(0, Math.ceil((recoveryEnd.getTime() - Date.now()) / 86400000)) : null;
    return <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-4"><div className="rounded-lg border-l-4 border-amber-500 bg-amber-50 p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="font-semibold text-amber-900">Your subscription payment needs attention.</p><p className="mt-1 text-sm text-amber-800">Guest check-in remains active. You can view this dashboard overview, but other features are locked until payment is resolved.{recoveryEnd ? ` Limited access ends ${recoveryEnd.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}${recoveryDays !== null ? ` (${recoveryDays} days remaining)` : ''}.` : ''}</p></div><button onClick={() => navigate('/business/billing')} className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-medium text-white hover:bg-amber-700">Restore full access →</button></div></div></div>;
  }

  if (!['trial', 'trialing'].includes(status) || daysLeft === null) return null;

  const isUrgent = daysLeft <= 3;
  const expiryDate = end ? new Date(end) : new Date(Date.now() + Math.max(0, daysLeft) * 24 * 60 * 60 * 1000);
  const expiry = expiryDate.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-4">
      <div className={`rounded-lg p-4 ${isUrgent ? 'bg-red-50 border-l-4 border-red-500' : 'bg-amber-50 border-l-4 border-amber-500'}`}>
        <div className="flex items-center justify-between flex-wrap gap-4">
          <div>
            <p className={`font-semibold ${isUrgent ? 'text-red-800' : 'text-amber-800'}`}>
              {daysLeft <= 0 ? 'Your free trial ends today.' : daysLeft === 1 ? 'Your free trial ends tomorrow.' : `Your free trial ends in ${daysLeft} days.`}
            </p>
            <p className={`text-sm mt-1 ${isUrgent ? 'text-red-700' : 'text-amber-700'}`}>
              Trial ends: <strong>{expiry}</strong>. Add your card details to avoid any interruption.
            </p>
          </div>
          <button onClick={() => navigate('/business/billing')} className={`px-4 py-2 text-white rounded-lg text-sm font-medium ${isUrgent ? 'bg-red-600 hover:bg-red-700' : 'bg-amber-600 hover:bg-amber-700'}`}>
            Choose a plan →
          </button>
        </div>
      </div>
    </div>
  );
}
