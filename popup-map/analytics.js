// Google Analytics is opt-in, and a blank/invalid measurement ID does nothing.
const measurementId = document.querySelector('meta[name="popup-ga4-id"]')?.content.trim() || '';
const key = 'popup-map:analytics-consent:v1';
const allowedSources = new Set(['naver', 'google', 'kakao', 'kakaotalk', 'instagram', 'threads', 'youtube', 'facebook', 'newsletter', 'blog']);
const allowedMedia = new Set(['social', 'referral', 'organic', 'email', 'messenger', 'qr']);
let enabled = false;
let loaded = false;
let viewed = false;

function gtag() { window.dataLayer.push(arguments); }

function pageLocation() {
  const url = new URL(location.href);
  const incoming = new URLSearchParams(url.search);
  url.hash = '';
  url.search = '';
  for (const [key, whitelist] of [['utm_source', allowedSources], ['utm_medium', allowedMedia]]) {
    const value = incoming.get(key)?.toLowerCase();
    if (whitelist.has(value)) url.searchParams.set(key, value);
  }
  return url.href;
}

function safeReferrer() {
  try {
    const ref = new URL(document.referrer);
    if (/^https?:$/.test(ref.protocol) && ref.origin !== location.origin) return ref.origin + '/';
  } catch { /* direct visit */ }
  return '';
}

function defaults() {
  return { page_location: pageLocation(), page_referrer: safeReferrer(), page_title: '팝업 지도' };
}

function enable() {
  window['ga-disable-' + measurementId] = false;
  enabled = true;
  if (!loaded) {
    loaded = true;
    window.dataLayer ||= [];
    gtag('consent', 'default', {
      analytics_storage: 'denied', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied',
    });
    gtag('consent', 'update', { analytics_storage: 'granted' });
    gtag('set', { allow_google_signals: false, allow_ad_personalization_signals: false, ...defaults() });
    gtag('js', new Date());
    gtag('config', measurementId, {
      send_page_view: false, allow_google_signals: false, allow_ad_personalization_signals: false,
      cookie_prefix: 'popupmap', cookie_path: '/popup-map/', ...defaults(),
    });
    const tag = document.createElement('script');
    tag.async = true;
    tag.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(measurementId);
    tag.referrerPolicy = 'no-referrer';
    document.head.append(tag);
  } else {
    gtag('consent', 'update', { analytics_storage: 'granted' });
  }
  if (!viewed) {
    viewed = true;
    gtag('event', 'page_view', { ...defaults(), send_to: measurementId });
  }
}

const actions = new Set(['pin', 'map_link', 'source_link']);
const surfaces = new Set(['map', 'calendar', 'list']);

export function popupClick(item, action, surface) {
  if (!enabled || !item || !actions.has(action) || !surfaces.has(surface) || !/^[a-z0-9][a-z0-9_-]{0,69}$/.test(item.id)) return;
  gtag('event', 'popup_click', {
    popup_id: item.id, popup_name: String(item.name || '').slice(0, 95), popup_action: action,
    popup_surface: surface, send_to: measurementId, ...defaults(),
  });
}

export function clusterClick(size) {
  if (!enabled || !Number.isSafeInteger(size) || size < 2) return;
  gtag('event', 'popup_cluster_click', { cluster_size: size, popup_surface: 'map', send_to: measurementId, ...defaults() });
}

export function initAnalytics() {
  if (!/^G-[A-Z0-9]{6,16}$/.test(measurementId) || new URL(location.href).searchParams.has('today')) return;
  const button = document.getElementById('analytics-toggle');
  const allow = document.getElementById('analytics-allow');
  const deny = document.getElementById('analytics-deny');
  const panel = document.getElementById('analytics-panel');
  if (!button || !allow || !deny || !panel) return;
  button.hidden = false;
  let choice;
  try { choice = localStorage.getItem(key); } catch { /* browser storage unavailable */ }
  if (choice === 'allow' && navigator.globalPrivacyControl !== true) enable();
  const toggle = (show) => {
    panel.hidden = !show;
    button.setAttribute('aria-expanded', String(show));
  };
  button.onclick = () => toggle(panel.hidden);
  if (choice == null && navigator.globalPrivacyControl !== true) toggle(true);
  if (navigator.globalPrivacyControl === true) {
    allow.disabled = true;
    return;
  }
  const save = (granted) => {
    try { localStorage.setItem(key, granted ? 'allow' : 'deny'); } catch { /* current page only */ }
    if (granted && !enabled) enable();
    else if (!granted && enabled) {
      enabled = false;
      window['ga-disable-' + measurementId] = true;
      gtag('consent', 'update', { analytics_storage: 'denied' });
    }
    toggle(false);
    button.focus();
  };
  allow.onclick = () => save(true);
  deny.onclick = () => save(false);
}
