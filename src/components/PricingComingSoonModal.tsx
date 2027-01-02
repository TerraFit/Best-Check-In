import { useEffect, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import TurnstileWidget from './TurnstileWidget';
import { useTranslation } from '../i18n';

type Props = {
  open: boolean;
  onClose: () => void;
  initialValues?: { companyName?: string; email?: string; telephone?: string; address?: string };
};

const ENTERPRISE_MESSAGE = 'Enterprise is designed for businesses managing 2 or more establishments. The base price covers up to 21 combined rooms; additional five-room blocks are charged beyond that, with applicable Enterprise volume discounts. Complete the form and we will contact you when centralised portfolio management and consolidated analytics become available.';

export default function PricingComingSoonModal({ open, onClose, initialValues }: Props) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);

  useEffect(() => {
    if (!open) {
      setBusy(false);
      setMessage('');
      setTurnstileToken('');
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose();
    };
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, busy, onClose]);

  const submitLead = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!turnstileToken) {
      setMessage(t('landing_form_security'));
      return;
    }
    setBusy(true);
    setMessage('');
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      const response = await fetch('/.netlify/functions/homepage-lead', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'inquiry',
          lead: {
            fullName: form.get('fullName'),
            companyName: form.get('companyName'),
            email: form.get('email'),
            telephone: form.get('telephone'),
            address: form.get('address'),
          },
          topic: 'Enterprise portfolio management availability',
          comments: ENTERPRISE_MESSAGE,
          turnstileToken,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || t('landing_form_error'));
      formElement.reset();
      setTurnstileToken('');
      setTurnstileResetKey((value) => value + 1);
      setMessage('Thank you. We will contact you when Enterprise portfolio management becomes available.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t('landing_form_error'));
    } finally {
      setBusy(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-stone-950/65 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="enterprise-coming-soon-title" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <div className="relative max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-3xl bg-white text-stone-900 shadow-2xl">
        <div className="flex items-start justify-between border-b border-stone-200 px-6 py-5 md:px-8">
          <div className="pr-6">
            <p className="text-xs font-bold uppercase tracking-[0.22em] text-amber-600">FastCheckIn Enterprise</p>
            <h2 id="enterprise-coming-soon-title" className="mt-2 text-2xl font-bold md:text-3xl">Enterprise is coming soon</h2>
            <p className="mt-3 text-sm leading-relaxed text-stone-600">{ENTERPRISE_MESSAGE}</p>
          </div>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="rounded-full p-2 text-stone-500 hover:bg-stone-100 disabled:opacity-40"><X className="h-6 w-6" /></button>
        </div>
        <form onSubmit={submitLead} className="px-6 py-6 md:px-8">
          <div className="grid gap-4 md:grid-cols-2">
            <label><span className="mb-1.5 block text-sm font-semibold">{t('landing_form_full_name')}</span><input name="fullName" required className="w-full rounded-xl border border-stone-300 bg-white px-4 py-3" /></label>
            <label><span className="mb-1.5 block text-sm font-semibold">{t('landing_form_company')}</span><input name="companyName" defaultValue={initialValues?.companyName || ''} required className="w-full rounded-xl border border-stone-300 bg-white px-4 py-3" /></label>
            <label><span className="mb-1.5 block text-sm font-semibold">{t('landing_form_email')}</span><input name="email" type="email" defaultValue={initialValues?.email || ''} required className="w-full rounded-xl border border-stone-300 bg-white px-4 py-3" /></label>
            <label><span className="mb-1.5 block text-sm font-semibold">{t('landing_form_telephone')}</span><input name="telephone" type="tel" defaultValue={initialValues?.telephone || ''} required className="w-full rounded-xl border border-stone-300 bg-white px-4 py-3" /></label>
            <label className="md:col-span-2"><span className="mb-1.5 block text-sm font-semibold">{t('landing_form_address')}</span><input name="address" defaultValue={initialValues?.address || ''} required className="w-full rounded-xl border border-stone-300 bg-white px-4 py-3" /></label>
          </div>
          <TurnstileWidget action="homepage-enquiry" onToken={setTurnstileToken} resetKey={turnstileResetKey} />
          {message && <p role="status" className="mt-5 rounded-xl border border-stone-200 bg-stone-50 px-4 py-3 text-sm text-stone-700">{message}</p>}
          <div className="mt-6 flex flex-wrap justify-end gap-3">
            <button type="button" onClick={onClose} disabled={busy} className="rounded-full border border-stone-300 px-6 py-3 text-sm font-bold text-stone-700 hover:bg-stone-50 disabled:opacity-40">{t('common_close')}</button>
            <button type="submit" disabled={busy} className="rounded-full bg-amber-500 px-6 py-3 text-sm font-bold text-stone-950 hover:bg-amber-400 disabled:opacity-60">{busy ? t('landing_form_sending') : 'Notify me when available'}</button>
          </div>
          <p className="mt-4 text-xs text-stone-500">{t('landing_form_privacy_note')}</p>
        </form>
      </div>
    </div>
  );
}
