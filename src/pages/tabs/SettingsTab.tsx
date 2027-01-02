import { useState } from 'react';
import { SettingsView, SettingsEditForm } from '../../components/dashboard';
import ChangeRequestModal from '../../components/ChangeRequestModal';
import { useTranslation } from '../../i18n';
import { getAuthHeader } from '../../utils/auth';
import HousekeepingInventorySettings from '../../components/housekeeping/HousekeepingInventorySettings';

interface SettingsTabProps {
  business: any;
  editingProfile: boolean;
  profileForm: any;
  savingProfile: boolean;
  businessId: string;
  onEdit: () => void;
  onCancelEdit: () => void;
  onSave: (formData: any) => void;
  newsletterEnabled: boolean;
  newsletterTitle: string;
  newsletterPrize: string;
  newsletterCta: string;
  newsletterTerms: string;
  newsletterDrawDate: string;
  newsletterShareText: string;
  savingNewsletter: boolean;
  onNewsletterEnabledChange: (enabled: boolean) => void;
  onNewsletterTitleChange: (title: string) => void;
  onNewsletterPrizeChange: (prize: string) => void;
  onNewsletterCtaChange: (cta: string) => void;
  onNewsletterTermsChange: (terms: string) => void;
  onNewsletterDrawDateChange: (date: string) => void;
  onNewsletterShareTextChange: (text: string) => void;
  onSaveNewsletter: () => void;
  onRefreshBusiness: () => void;
}

export function SettingsTab(props: SettingsTabProps) {
  const { t } = useTranslation();
  const [downloadingPoster, setDownloadingPoster] = useState(false);
  const [posterError, setPosterError] = useState('');
  const [changeRequestField, setChangeRequestField] = useState<{
    field: string;
    currentValue: string;
    label: string;
  } | null>(null);

  const handleChangeRequest = (field: string, currentValue: string, label: string) => {
    setChangeRequestField({ field, currentValue, label });
  };

  const handleChangeRequestClose = () => {
    setChangeRequestField(null);
  };

  const handleChangeRequestSubmit = () => {
    setChangeRequestField(null);
    props.onRefreshBusiness();
  };

  return (
    <div className="bg-white rounded-lg shadow p-6">
      <h3 className="text-lg font-semibold text-gray-900 mb-4">{t('dashboard_settings')}</h3>
      
      {/* Business Profile Section */}
      {!props.editingProfile ? (
        <SettingsView 
          business={props.business} 
          businessId={props.businessId} 
          onEdit={props.onEdit}
          onRequestChange={handleChangeRequest}
        />
      ) : (
        <SettingsEditForm
          initialForm={props.profileForm}
          onSave={props.onSave}
          onCancel={props.onCancelEdit}
          saving={props.savingProfile}
        />
      )}

      {/* Guest Check-in Poster */}
      <div className="mt-8 pt-6 border-t border-gray-200">
        <h4 className="text-md font-semibold text-gray-900 mb-2">Guest check-in poster</h4>
        <p className="text-sm text-gray-600 mb-4">
          Download your personalised A4 QR poster as an HTML file. Open the file in a browser to print it or save it as a PDF.
        </p>
        {props.business?.status === 'approved' && props.business?.service_paused !== true ? (
          <button
            type="button"
            disabled={downloadingPoster}
            onClick={async () => {
              setDownloadingPoster(true);
              setPosterError('');
              try {
                const response = await fetch(`/.netlify/functions/download-business-qr-poster?businessId=${encodeURIComponent(props.businessId)}`, {
                  method: 'GET',
                  headers: getAuthHeader()
                });
                if (!response.ok) {
                  let message = 'Could not download the guest check-in poster.';
                  try { const data = await response.json(); if (data?.error) message = data.error; } catch { /* retain generic message */ }
                  throw new Error(message);
                }
                const html = await response.text();
                const posterPage = new Blob([html], { type: 'text/html;charset=utf-8' });
                const objectUrl = URL.createObjectURL(posterPage);
                const link = document.createElement('a');
                link.href = objectUrl;
                link.download = 'FastCheckIn-Guest-Check-in-Poster-A4.html';
                document.body.appendChild(link);
                link.click();
                link.remove();
                window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
              } catch (error: any) {
                setPosterError(error?.message || 'Could not download the guest check-in poster.');
              } finally {
                setDownloadingPoster(false);
              }
            }}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-orange-500 hover:bg-orange-600 disabled:bg-orange-300 text-white font-medium transition-colors"
          >
            {downloadingPoster ? 'Preparing poster…' : 'Download A4 QR poster (HTML)'}
          </button>
        ) : (
          <p className="text-sm text-gray-500">The poster will be available once your business account is approved and active.</p>
        )}
        {posterError && <p role="alert" className="mt-2 text-sm text-red-600">{posterError}</p>}
      </div>

      {/* Newsletter Settings Section */}
      <div className="mt-8 pt-6 border-t border-gray-200">
        <h4 className="text-md font-semibold text-gray-900 mb-4">{t('settings_newsletter')}</h4>
        <div className="space-y-4">
          <div className="flex items-center gap-3">
            <input
              type="checkbox"
              id="newsletterEnabled"
              checked={props.newsletterEnabled}
              onChange={(e) => props.onNewsletterEnabledChange(e.target.checked)}
              className="w-4 h-4 text-orange-500 rounded focus:ring-orange-500"
            />
            <label htmlFor="newsletterEnabled" className="text-sm font-medium text-gray-700">
              {t('settings_newsletter_enable')}
            </label>
          </div>

          {props.newsletterEnabled && (
            <>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('settings_newsletter_title')}</label>
                <input
                  type="text"
                  value={props.newsletterTitle}
                  onChange={(e) => props.onNewsletterTitleChange(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('settings_newsletter_prize')}</label>
                <input
                  type="text"
                  value={props.newsletterPrize}
                  onChange={(e) => props.onNewsletterPrizeChange(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('settings_newsletter_cta')}</label>
                <input
                  type="text"
                  value={props.newsletterCta}
                  onChange={(e) => props.onNewsletterCtaChange(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('settings_newsletter_terms')}</label>
                <input
                  type="text"
                  value={props.newsletterTerms}
                  onChange={(e) => props.onNewsletterTermsChange(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('settings_newsletter_draw_date')}</label>
                <input
                  type="date"
                  value={props.newsletterDrawDate}
                  onChange={(e) => props.onNewsletterDrawDateChange(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('settings_newsletter_share_text')}</label>
                <input
                  type="text"
                  value={props.newsletterShareText}
                  onChange={(e) => props.onNewsletterShareTextChange(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg"
                />
              </div>
              <button
                onClick={props.onSaveNewsletter}
                disabled={props.savingNewsletter}
                className={`px-4 py-2 rounded-lg text-white font-medium transition-colors ${
                  props.savingNewsletter 
                    ? 'bg-orange-400 cursor-not-allowed' 
                    : 'bg-orange-500 hover:bg-orange-600'
                }`}
              >
                {props.savingNewsletter ? t('common_processing') : t('settings_save_newsletter')}
              </button>
            </>
          )}
        </div>
      </div>

      <HousekeepingInventorySettings businessId={props.businessId} />

      {/* Change Request Modal */}
      {changeRequestField && (
        <ChangeRequestModal
          fieldName={changeRequestField.field}
          currentValue={changeRequestField.currentValue}
          label={changeRequestField.label}
          businessId={props.businessId}
          businessName={props.business?.trading_name || ''}
          onClose={handleChangeRequestClose}
          onSubmit={handleChangeRequestSubmit}
        />
      )}
    </div>
  );
}
