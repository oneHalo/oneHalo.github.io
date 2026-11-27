// Sends one lightweight "visit" ping to /api/track per browser tab session.
// The server adds the approximate location from Vercel's geo headers and
// sends you the alert.
//
// To stop getting alerts for your own visits, open the live site in your
// browser, open DevTools → Console, and run:  localStorage.wa_notrack = '1'

export function trackVisit() {
  if (process.env.NODE_ENV !== 'production') return;

  try {
    if (window.localStorage.getItem('wa_notrack') === '1') return;
    if (window.sessionStorage.getItem('wa_tracked')) return;
    window.sessionStorage.setItem('wa_tracked', '1');
  } catch (e) {
    // Storage can be blocked (private mode etc.) — still send the ping.
  }

  const payload = {
    path: window.location.pathname,
    referrer: document.referrer,
    lang: navigator.language,
    screen: `${window.screen.width}x${window.screen.height}`,
  };

  fetch('/api/track', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    keepalive: true,
  }).catch(() => {});
}
