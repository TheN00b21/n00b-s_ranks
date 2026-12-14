const ACCOUNT_ID = '1120217832';
const CACHE_TTL_MS = 5 * 60 * 1000;
const ALLOWED_ORIGINS = new Set([
  'https://then00b21.github.io',
  'http://localhost:5500',
  'http://127.0.0.1:5500'
]);
const SUBRANK_NUMERALS = ['', 'I', 'II', 'III', 'IV', 'V', 'VI'];

let cachedData = null;
let cachedAt = 0;
let pendingRequest = null;

class UpstreamError extends Error {
  constructor(source, status) {
    super(`${source} returned HTTP ${status}`);
    this.source = source;
    this.status = status;
  }
}

async function fetchJson(url, source) {
  const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new UpstreamError(source, response.status);
  return response.json();
}

async function loadRankData() {
  const [rank, leaderboard] = await Promise.all([
    fetchJson(
      `https://api.deadlock-api.com/v1/players/${ACCOUNT_ID}/rank`,
      'deadlock_api'
    ),
    fetchJson(
      `https://statlocker.gg/api/leaderboard/get-ranked-badge/${ACCOUNT_ID}`,
      'statlocker'
    )
  ]);

  if (!Number.isInteger(rank.rank) || !Number.isInteger(rank.subrank) ||
      rank.rank < 0 || rank.subrank < 0 || rank.subrank > 6) {
    throw new Error('Deadlock API returned invalid rank data');
  }
  if (typeof leaderboard.found !== 'boolean' ||
      (leaderboard.found &&
        (typeof leaderboard.region !== 'string' ||
          !Number.isInteger(leaderboard.position) ||
          leaderboard.position < 1))) {
    throw new Error('Statlocker returned invalid leaderboard data');
  }

  const rankAsset = await fetchJson(
    `https://api.deadlock-api.com/v1/assets/ranks/${rank.rank}`,
    'deadlock_api'
  );
  if (typeof rankAsset.name !== 'string' || !rankAsset.images) {
    throw new Error('Deadlock API returned invalid rank assets');
  }

  const subrankImage = rankAsset.images[`large_subrank${rank.subrank}_webp`];
  const rankImageUrl = rank.subrank > 0 && typeof subrankImage === 'string'
    ? subrankImage
    : rankAsset.images.large_webp;
  if (typeof rankImageUrl !== 'string') {
    throw new Error('Deadlock API did not provide a rank badge');
  }

  return {
    leaderboardLabel: leaderboard.found
      ? `${leaderboard.region} #${leaderboard.position}`
      : 'Not ranked on Statlocker',
    rankBadgeLabel: `${rankAsset.name}${rank.subrank > 0 ? ` ${SUBRANK_NUMERALS[rank.subrank]}` : ''}`,
    rankImageUrl,
    updatedAt: new Date().toISOString()
  };
}

async function getRankData() {
  if (cachedData && Date.now() - cachedAt < CACHE_TTL_MS) return cachedData;
  if (pendingRequest) return pendingRequest;

  pendingRequest = loadRankData();
  try {
    cachedData = await pendingRequest;
    cachedAt = Date.now();
    return cachedData;
  } finally {
    pendingRequest = null;
  }
}

function corsHeaders(origin) {
  const headers = new Headers({ 'Vary': 'Origin' });
  if (ALLOWED_ORIGINS.has(origin)) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Methods', 'GET, OPTIONS');
    headers.set('Access-Control-Allow-Headers', 'Content-Type');
    headers.set('Access-Control-Max-Age', '86400');
  }
  return headers;
}

function jsonResponse(data, status, origin) {
  const headers = corsHeaders(origin);
  headers.set('Cache-Control', status === 200 ? 'public, max-age=300' : 'no-store');
  headers.set('Content-Type', 'application/json; charset=utf-8');

  return new Response(JSON.stringify(data), { status, headers });
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');

    if (origin && !ALLOWED_ORIGINS.has(origin)) {
      return jsonResponse({ error: 'origin_not_allowed' }, 403, null);
    }

    if (request.method === 'OPTIONS') {
      const headers = corsHeaders(origin);
      headers.set('Cache-Control', 'no-store');
      return new Response(null, {
        status: 204,
        headers
      });
    }

    if (url.pathname !== '/api/deadlock/player') {
      return jsonResponse({ error: 'not_found' }, 404, origin);
    }
    if (request.method !== 'GET') {
      return jsonResponse({ error: 'method_not_allowed' }, 405, origin);
    }

    try {
      return jsonResponse(await getRankData(), 200, origin);
    } catch (error) {
      console.error('Deadlock rank Worker error', error);
      if (error instanceof UpstreamError) {
        return jsonResponse({
          error: 'upstream_error',
          source: error.source,
          status: error.status
        }, 502, origin);
      }
      return jsonResponse({ error: 'worker_error' }, 502, origin);
    }
  }
};
