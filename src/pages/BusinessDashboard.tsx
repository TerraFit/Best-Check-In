// src/pages/BusinessDashboard.tsx
// i18n: tab labels and loading text via t()
import { useMemo, useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { getAuthHeader } from '../utils/auth';
import { useDashboardState } from '../hooks/useDashboardState';
import { useBusinessData } from '../hooks/useBusinessData';
import { useFilters } from '../hooks/useFilters';
import { Header, TrialBanner, NavigationTabs, DashboardModals } from '../components/dashboard';
import { OverviewTab, CheckinsTab, ReportsTab, SettingsTab } from './tabs';
import RoomsDashboardTab from './RoomsDashboardTab';
import { SubscriptionTier } from '../types/analytics';
import StaffPortalTab from './tabs/StaffPortalTab';
import HousekeepingTab from './tabs/HousekeepingTab';
import LostFoundTab from './tabs/LostFoundTab';
import { businessOwnerPrincipal, filterTabs } from '../services/rbacService';
import { UpgradePromptModal } from '../components/analytics/UpgradePromptModal';
import { t } from '../i18n';

export default function BusinessDashboard() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { getBusinessId, handleLogout } = useAuth();
  const { currentPage, setCurrentPage, pageSize, setPageSize, totalBookingsCount: localTotalBookingsCount, totalPages: localTotalPages, activeTab, setActiveTab, showQRModal, setShowQRModal, showImportModal, setShowImportModal, editingProfile, setEditingProfile, savingProfile, setSavingProfile, guestChartType, setGuestChartType, referralChartType, setReferralChartType, trialDaysLeft, subscriptionStatus, setSubscriptionStatus, profileForm, setProfileForm, newsletterEnabled, setNewsletterEnabled, newsletterTitle, setNewsletterTitle, newsletterPrize, setNewsletterPrize, newsletterCta, setNewsletterCta, newsletterTerms, setNewsletterTerms, newsletterDrawDate, setNewsletterDrawDate, newsletterShareText, setNewsletterShareText, savingNewsletter, setSavingNewsletter, subscribers, setSubscribers, showSubscribers, setShowSubscribers, loadingSubscribers, setLoadingSubscribers, showAppealModal, setShowAppealModal, rejectedRequest, setRejectedRequest } = useDashboardState();
  const { currentFilters, updateFilter: updateFilterBase, clearCurrentFilters, isFilterActive } = useFilters(activeTab);
  const updateFilter = useCallback((key: string, value: any) => { updateFilterBase(key as any, value); setCurrentPage(1); }, [updateFilterBase, setCurrentPage]);
  const { business, bookings, loading, refreshing, todayArrivals, todayStayovers, todayCheckouts, totalBookingsCount: apiTotalBookings, totalPages: apiTotalPages, uniqueProvinces: dataUniqueProvinces, uniqueCities: dataUniqueCities, uniqueCountries: dataUniqueCountries, refreshData } = useBusinessData(activeTab, currentPage, pageSize, currentFilters);
  const uniqueProvinces = dataUniqueProvinces?.length ? dataUniqueProvinces : [];
  const uniqueCities = dataUniqueCities?.length ? dataUniqueCities : [];
  const uniqueCountries = dataUniqueCountries?.length ? dataUniqueCountries : [];
  const [roomUpgradeOpen, setRoomUpgradeOpen] = useState(false);
  const [roomUpgradeCurrentTier, setRoomUpgradeCurrentTier] = useState<SubscriptionTier>('starter');
  const [roomUpgradeTargetTier, setRoomUpgradeTargetTier] = useState<string>('growth');
  const [limitedAccess, setLimitedAccess] = useState(false);
  const [showBillingBlock, setShowBillingBlock] = useState(false);

  useEffect(() => {
    const businessId = getBusinessId();
    if (!businessId) return;
    let cancelled = false;
    fetch(`/.netlify/functions/get-subscription-status?businessId=${encodeURIComponent(businessId)}`, { headers: getAuthHeader() })
      .then(response => response.ok ? response.json() : null)
      .then(data => { if (!cancelled && data) { setSubscriptionStatus(data.status || ''); setLimitedAccess(['checkin_only', 'past_due', 'restricted'].includes(data.status)); } })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [getBusinessId]);

  useEffect(() => { const tab = searchParams.get('tab'); if (limitedAccess && tab && tab !== 'overview') { setActiveTab('overview'); setSearchParams(prev => { const next = new URLSearchParams(prev); next.set('tab', 'overview'); return next; }); setShowBillingBlock(true); return; } if (tab && tab !== activeTab) setActiveTab(tab); }, [searchParams, activeTab, setActiveTab, limitedAccess, setSearchParams]);
  useEffect(() => { if (business) { setNewsletterEnabled(business.newsletter_enabled ?? false); setNewsletterTitle(business.newsletter_title || 'Win Your Next Stay With Us'); setNewsletterPrize(business.newsletter_prize || 'TWO nights for TWO (B&B) + welcome bottle of champagne'); setNewsletterCta(business.newsletter_cta || 'Subscribe now, only takes 1 click.'); setNewsletterTerms(business.newsletter_terms || '*T&C\'s apply. Winner announced monthly.'); setNewsletterDrawDate(business.newsletter_draw_date || ''); setNewsletterShareText(business.newsletter_share_text || 'Want better odds? Share this with friends and family!'); } }, [business]);
  useEffect(() => { if (business && editingProfile) { setProfileForm({ total_rooms: String(business.total_rooms ?? ''), max_rooms: String(business.max_rooms ?? ''), logo_url: business.logo_url || '', hero_image_url: business.hero_image_url || '', slogan: business.slogan || '', welcome_message: business.welcome_message || '', email: business.email || '', secondary_email: business.secondary_email || '', phone: business.phone || '', mobile_phone: business.mobile_phone || '', secondary_phone: business.secondary_phone || '' }); } }, [business, editingProfile, setProfileForm]);
  const subscriptionTier = useMemo((): SubscriptionTier => { if (!business) return 'starter'; const planFields = [business.current_plan, business.plan, business.subscription_plan]; for (const field of planFields) { if (field) { const normalized = field.toLowerCase(); if (['starter','growth','pro','business','enterprise'].includes(normalized)) return normalized as SubscriptionTier; } } const tier = business.subscription_tier?.toLowerCase() || ''; if (['monthly','annual','trial','complimentary'].includes(tier)) { const rooms = business.total_rooms || 0; if (rooms >= 16) return 'business'; if (rooms >= 11) return 'pro'; if (rooms >= 6) return 'growth'; return 'starter'; } if (['starter','growth','pro','business'].includes(tier)) return tier as SubscriptionTier; const rooms = business.total_rooms || 0; if (rooms >= 16) return 'business'; if (rooms >= 11) return 'pro'; if (rooms >= 6) return 'growth'; return 'starter'; }, [business]);
  const displayTotalBookings = apiTotalBookings || localTotalBookingsCount || 0;
  const displayTotalPages = apiTotalPages || localTotalPages || 1;
  const getStatusBadge = useCallback((status: string) => { const styles: Record<string,string> = { checked_in:'bg-green-100 text-green-800', completed:'bg-blue-100 text-blue-800', confirmed:'bg-yellow-100 text-yellow-800', cancelled:'bg-red-100 text-red-800', pending:'bg-gray-100 text-gray-800' }; return styles[status] || 'bg-gray-100 text-gray-800'; }, []);
  const filteredCheckinsBookings = useMemo(() => bookings, [bookings]);

  const saveBusinessProfile = useCallback(async (formData: typeof profileForm) => {
    if (!business?.id) { alert(t('error_unexpected')); return; }
    setSavingProfile(true);
    try {
      const requestedTotalRooms = Number(formData.total_rooms);
      if (!Number.isInteger(requestedTotalRooms) || requestedTotalRooms < 0) {
        throw new Error('Total Rooms must be a non-negative whole number.');
      }
      const updateData = {
        businessId: business.id,
        total_rooms: requestedTotalRooms,
        slogan: formData.slogan || '',
        welcome_message: formData.welcome_message || '',
        logo_url: formData.logo_url || business.logo_url || '',
        hero_image_url: formData.hero_image_url || business.hero_image_url || '',
        email: formData.email || business.email || '',
        secondary_email: formData.secondary_email || business.secondary_email || '',
        phone: formData.phone || business.phone || '',
        mobile_phone: formData.mobile_phone || business.mobile_phone || '',
        secondary_phone: formData.secondary_phone || business.secondary_phone || ''
      };

      console.log('📝 Saving business profile fields:', Object.keys(updateData).filter(key => key !== 'businessId'));
      const response = await fetch('/.netlify/functions/update-business-profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeader() },
        body: JSON.stringify(updateData)
      });
      const responseData = await response.json().catch(() => ({}));
      if (!response.ok || responseData.success !== true) {
        if (responseData.code === 'ROOM_LIMIT_REACHED') {
          const maxRooms = Number(responseData.maxRooms);
          const currentTier: SubscriptionTier = maxRooms <= 5 ? 'starter' : maxRooms <= 10 ? 'growth' : maxRooms <= 15 ? 'pro' : maxRooms <= 20 ? 'business' : 'enterprise';
          const targetTier = currentTier === 'starter' ? 'growth' : currentTier === 'growth' ? 'pro' : currentTier === 'pro' ? 'business' : 'enterprise';
          setRoomUpgradeCurrentTier(currentTier);
          setRoomUpgradeTargetTier(targetTier);
          setRoomUpgradeOpen(true);
          return;
        }
        throw new Error(responseData.error || 'Failed to update profile');
      }

      const freshBusiness = await refreshData();
      if (!freshBusiness) throw new Error('Profile was saved but the fresh business profile could not be loaded');

      setProfileForm({
        total_rooms: String(freshBusiness.total_rooms ?? ''),
        max_rooms: String(freshBusiness.max_rooms ?? ''),
        logo_url: freshBusiness.logo_url || '',
        hero_image_url: freshBusiness.hero_image_url || '',
        slogan: freshBusiness.slogan || '',
        welcome_message: freshBusiness.welcome_message || '',
        email: freshBusiness.email || '',
        secondary_email: freshBusiness.secondary_email || '',
        phone: freshBusiness.phone || '',
        mobile_phone: freshBusiness.mobile_phone || '',
        secondary_phone: freshBusiness.secondary_phone || ''
      });
      setEditingProfile(false);
      alert(t('common_success'));
    } catch (error) {
      console.error('Error saving profile:', error);
      alert(error instanceof Error ? error.message : t('error_unexpected'));
    } finally { setSavingProfile(false); }
  }, [business, refreshData, setEditingProfile, setProfileForm, setSavingProfile]);

  const saveNewsletterSettings = useCallback(async () => { if (!business?.id) { alert(t('error_unexpected')); return; } setSavingNewsletter(true); try { const newsletterData = { businessId: business.id, newsletter_enabled: newsletterEnabled, newsletter_title: newsletterTitle, newsletter_prize: newsletterPrize, newsletter_cta: newsletterCta, newsletter_terms: newsletterTerms, newsletter_draw_date: newsletterDrawDate || null, newsletter_share_text: newsletterShareText }; const response = await fetch('/.netlify/functions/update-business-profile', { method:'POST', headers:{'Content-Type':'application/json', ...getAuthHeader()}, body:JSON.stringify(newsletterData) }); if (!response.ok) { const errorData = await response.json(); throw new Error(errorData.error || 'Failed to save newsletter settings'); } await refreshData(); alert(t('common_success')); } catch (error) { console.error('Error saving newsletter settings:', error); alert(t('error_unexpected')); } finally { setSavingNewsletter(false); } }, [business?.id, newsletterEnabled, newsletterTitle, newsletterPrize, newsletterCta, newsletterTerms, newsletterDrawDate, newsletterShareText, refreshData, setSavingNewsletter]);

  const principal = businessOwnerPrincipal();
  const tabs = filterTabs(principal, [{id:'overview',name:t('dashboard_overview')},{id:'checkins',name:t('dashboard_checkins')},{id:'reports',name:t('dashboard_reports')},{id:'rooms',name:t('nav_rooms')},{id:'housekeeping',name:t('nav_housekeeping')},{id:'lost_found',name:t('nav_lost_found')},{id:'staff',name:t('nav_staff')},{id:'settings',name:t('dashboard_settings')}]);
  const handleTabChange = useCallback((tabId: string) => { if (limitedAccess && tabId !== 'overview') { setShowBillingBlock(true); return; } setActiveTab(tabId); setCurrentPage(1); setSearchParams(prev => { const next = new URLSearchParams(prev); next.set('tab', tabId); return next; }); }, [limitedAccess, setActiveTab, setCurrentPage, setSearchParams]);
  if (loading) return <div className="min-h-screen flex items-center justify-center bg-gray-50"><div className="text-center"><div className="animate-spin rounded-full h-12 w-12 border-b-2 border-orange-500 mx-auto mb-4"></div><p className="text-gray-500">{t('common_loading')}</p></div></div>;
  return <div className="min-h-screen bg-gray-50"><Header business={business} refreshing={refreshing} onRefresh={refreshData} onLogout={handleLogout} onShowQRModal={() => setShowQRModal(true)} limitedAccess={limitedAccess} /><TrialBanner subscriptionStatus={subscriptionStatus} trialDaysLeft={trialDaysLeft} />{business?.status === 'pending' && <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 pt-5"><div role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-900"><p className="font-semibold">Your application is under review</p><p className="mt-1">FastCheckIn will verify the information and documents you submitted and will complete review and approval within 48 business hours. You are responsible for ensuring that all application information is accurate and complete. You can use your dashboard while we review your application; live guest check-in will become available once your application is approved.</p></div></div>}<NavigationTabs tabs={tabs} activeTab={activeTab} onTabChange={handleTabChange} /><main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
    {activeTab === 'overview' && <OverviewTab business={business} todayArrivals={todayArrivals} todayStayovers={todayStayovers} todayCheckouts={todayCheckouts} businessId={business?.id || getBusinessId() || ''} onShowQRModal={() => setShowQRModal(true)} onShowImportModal={() => setShowImportModal(true)} limitedAccess={limitedAccess} />}
    {activeTab === 'checkins' && <CheckinsTab bookings={bookings} filteredBookings={filteredCheckinsBookings} totalBookings={displayTotalBookings} currentPage={currentPage} totalPages={displayTotalPages} pageSize={pageSize} onPageChange={setCurrentPage} onPageSizeChange={size => {setPageSize(size);setCurrentPage(1);}} filters={currentFilters} onUpdateFilter={updateFilter} onClearFilters={clearCurrentFilters} isFilterActive={isFilterActive} uniqueProvinces={uniqueProvinces} uniqueCities={uniqueCities} uniqueCountries={uniqueCountries} getStatusBadge={getStatusBadge} isLoading={bookings.length===0} businessId={business?.id || getBusinessId() || ''} businessName={business?.trading_name || ''} />}
    {activeTab === 'reports' && <ReportsTab bookings={bookings} totalBookings={displayTotalBookings} />}
    {activeTab === 'rooms' && <RoomsDashboardTab businessOverride={business} />}
    {activeTab === 'housekeeping' && <div className="space-y-4"><div className="flex justify-end"><button type="button" onClick={()=>navigate('/business/housekeeping-settings')} className="text-sm font-medium text-orange-600 hover:text-orange-700">{t('housekeeping_title')} {t('nav_settings')} →</button></div><HousekeepingTab businessId={business?.id || getBusinessId() || ''} /></div>}
    {activeTab === 'lost_found' && <LostFoundTab mode="business" businessId={business?.id || getBusinessId() || ''} businessName={business?.trading_name || business?.name || ''} canCreate canEdit canDispose />}
    {activeTab === 'staff' && <StaffPortalTab businessId={business?.id || getBusinessId() || ''} />}
    {activeTab === 'settings' && <SettingsTab business={business} editingProfile={editingProfile} profileForm={profileForm} savingProfile={savingProfile} businessId={getBusinessId() || ''} onEdit={()=>setEditingProfile(true)} onCancelEdit={()=>setEditingProfile(false)} onSave={saveBusinessProfile} newsletterEnabled={newsletterEnabled} newsletterTitle={newsletterTitle} newsletterPrize={newsletterPrize} newsletterCta={newsletterCta} newsletterTerms={newsletterTerms} newsletterDrawDate={newsletterDrawDate} newsletterShareText={newsletterShareText} savingNewsletter={savingNewsletter} onNewsletterEnabledChange={setNewsletterEnabled} onNewsletterTitleChange={setNewsletterTitle} onNewsletterPrizeChange={setNewsletterPrize} onNewsletterCtaChange={setNewsletterCta} onNewsletterTermsChange={setNewsletterTerms} onNewsletterDrawDateChange={setNewsletterDrawDate} onNewsletterShareTextChange={setNewsletterShareText} onSaveNewsletter={saveNewsletterSettings} onRefreshBusiness={refreshData} />}
  </main><DashboardModals showQRModal={showQRModal} showImportModal={showImportModal} showAppealModal={showAppealModal} business={business} rejectedRequest={rejectedRequest} onCloseQR={()=>setShowQRModal(false)} onCloseImport={()=>setShowImportModal(false)} onCloseAppeal={()=>{setShowAppealModal(false);setRejectedRequest(null);}} onImportComplete={async ()=>{await refreshData();setShowImportModal(false);}} onAppealSubmit={refreshData} loadBookings={refreshData} fetchChangeRequests={refreshData} />
  {showBillingBlock && <div className="fixed inset-0 z-[110] bg-stone-900/80 flex items-center justify-center p-5"><div className="max-w-md w-full rounded-2xl bg-white p-8 text-center shadow-2xl"><div className="text-4xl mb-4">🔒</div><h2 className="text-xl font-bold text-stone-900 mb-3">Subscription payment required</h2><p className="text-stone-600 mb-6">{subscriptionStatus === 'restricted' ? 'Your 60-day recovery period has ended. New guest check-ins are paused, but your dashboard overview and records remain accessible. Restore billing to resume operations.' : 'Guest check-in remains available during the 60-day recovery period, and your dashboard overview is still accessible. To use this feature, please resolve your outstanding payment and restore your full subscription.'}</p><button onClick={() => navigate('/business/billing')} className="w-full rounded-lg bg-orange-500 px-5 py-3 font-semibold text-white hover:bg-orange-600">Restore full access →</button><button onClick={() => setShowBillingBlock(false)} className="mt-3 text-sm text-stone-500 hover:text-stone-700">Return to overview</button></div></div>}
  <UpgradePromptModal isOpen={roomUpgradeOpen} onClose={()=>setRoomUpgradeOpen(false)} currentTier={roomUpgradeCurrentTier} featureName="Additional rooms" targetTier={roomUpgradeTargetTier} onUpgrade={()=>navigate('/billing')} onCompare={()=>navigate('/billing')} />
  </div>;
}
