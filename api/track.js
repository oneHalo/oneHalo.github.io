// POST /api/track — sends you a private alert for each new visitor.
//
// Location comes from the geolocation headers Vercel adds to every request
// (https://vercel.com/docs/headers/request-headers). It is approximate
// (city level, based on the visitor's IP), not GPS.
//
// Set ONE of these in Vercel → Project → Settings → Environment Variables:
//   DISCORD_WEBHOOK_URL                  (Discord channel → Integrations → Webhooks)
//   TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID (bot from @BotFather)
//
// The raw IP address is never sent anywhere. It is hashed with a secret so
// you can still recognise the same visitor coming back.

const crypto = require('crypto');

const BOT_UA = /bot|crawl|spider|slurp|preview|headless|lighthouse|vercel|monitor|curl|wget|python|axios|node-fetch|go-http/i;

function geoHeader(req, name) {
  const raw = req.headers[name];
  if (!raw) return null;
  const value = Array.isArray(raw) ? raw[0] : raw;
  try {
    return decodeURIComponent(value); // Vercel URL-encodes city names
  } catch (e) {
    return value;
  }
}

function clientIp(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return forwarded || String(req.headers['x-real-ip'] || '') || (req.socket && req.socket.remoteAddress) || '';
}

function countryName(code) {
  if (!code) return null;
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) || code;
  } catch (e) {
    return code;
  }
}

function referrerHost(ref) {
  if (!ref) return 'Direct (typed URL or bookmark)';
  try {
    return new URL(ref).hostname.replace(/^www\./, '');
  } catch (e) {
    return 'Unknown';
  }
}

function describeDevice(ua) {
  const os = /Windows/.test(ua) ? 'Windows'
    : /iPhone|iPad|iPod/.test(ua) ? 'iOS'
    : /Android/.test(ua) ? 'Android'
    : /CrOS/.test(ua) ? 'ChromeOS'
    : /Mac OS X|Macintosh/.test(ua) ? 'macOS'
    : /Linux/.test(ua) ? 'Linux' : 'unknown OS';
  const browser = /Edg\//.test(ua) ? 'Edge'
    : /OPR\/|Opera/.test(ua) ? 'Opera'
    : /SamsungBrowser/.test(ua) ? 'Samsung Internet'
    : /Firefox\/|FxiOS/.test(ua) ? 'Firefox'
    : /Chrome\/|CriOS/.test(ua) ? 'Chrome'
    : /Safari\//.test(ua) ? 'Safari' : 'Unknown browser';
  return `${browser} on ${os}`;
}

// Client-sent values: keep only harmless characters.
function cleanShort(value, pattern) {
  return typeof value === 'string' ? value.slice(0, 20).replace(pattern, '') : '';
}

async function sendDiscord(webhookUrl, text) {
  const response = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content: text, allowed_mentions: { parse: [] } }),
  });
  if (!response.ok) throw new Error(`Discord webhook returned HTTP ${response.status}`);
}

async function sendTelegram(botToken, chatId, text) {
  const response = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, link_preview_options: { is_disabled: true } }),
  });
  if (!response.ok) throw new Error(`Telegram returned HTTP ${response.status}`);
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).end();
  }

  // Only alert on real production traffic (skip preview deployments).
  if (process.env.VERCEL_ENV && process.env.VERCEL_ENV !== 'production') {
    return res.status(204).end();
  }

  // Reject posts coming from other websites.
  const origin = req.headers.origin;
  if (origin) {
    try {
      if (new URL(origin).host !== req.headers.host) return res.status(403).end();
    } catch (e) {
      return res.status(403).end();
    }
  }

  const ua = String(req.headers['user-agent'] || '');
  if (!ua || BOT_UA.test(ua)) return res.status(204).end();

  const discordUrl = process.env.DISCORD_WEBHOOK_URL;
  const telegramToken = process.env.TELEGRAM_BOT_TOKEN;
  const telegramChat = process.env.TELEGRAM_CHAT_ID;
  if (!discordUrl && !(telegramToken && telegramChat)) {
    console.error('track: no DISCORD_WEBHOOK_URL or TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID set');
    return res.status(204).end();
  }

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch (e) {
      body = {};
    }
  }
  body = body && typeof body === 'object' ? body : {};

  const lat = parseFloat(geoHeader(req, 'x-vercel-ip-latitude'));
  const lon = parseFloat(geoHeader(req, 'x-vercel-ip-longitude'));
  const region = geoHeader(req, 'x-vercel-ip-country-region');
  const city = geoHeader(req, 'x-vercel-ip-city');
  const place = [city, region !== city ? region : null, countryName(geoHeader(req, 'x-vercel-ip-country'))]
    .filter(Boolean)
    .join(', ') || 'Unknown location';

  const ip = clientIp(req);
  const salt = process.env.VISITOR_SALT || discordUrl || telegramToken;
  const visitorId = ip
    ? crypto.createHash('sha256').update(`${salt}:${ip}`).digest('hex').slice(0, 6)
    : 'unknown';

  const lang = cleanShort(body.lang, /[^A-Za-z-]/g);
  const screen = cleanShort(body.screen, /[^0-9x]/g);
  const deviceLine = [describeDevice(ua), lang, screen].filter(Boolean).join(' · ');

  const lines = [
    `New visitor to ${req.headers.host || 'your site'}`,
    place,
    `From: ${referrerHost(body.referrer)}`,
    `Device: ${deviceLine}`,
  ];
  if (Number.isFinite(lat) && Number.isFinite(lon)) {
    const mapUrl = `https://www.google.com/maps?q=${lat},${lon}`;
    lines.push(`Map: ${discordUrl ? `<${mapUrl}>` : mapUrl}`); // <...> stops Discord's link preview
  }
  lines.push(`Visitor ID: ${visitorId}`);
  const text = lines.join('\n');

  const sends = [];
  if (discordUrl) sends.push(sendDiscord(discordUrl, text));
  if (telegramToken && telegramChat) sends.push(sendTelegram(telegramToken, telegramChat, text));

  const results = await Promise.allSettled(sends);
  results
    .filter((r) => r.status === 'rejected')
    .forEach((r) => console.error('track: alert failed', r.reason));

  return res.status(204).end();
};
