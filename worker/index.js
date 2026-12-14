const ACCOUNT_ID = '1120217832';
const CACHE_TTL_MS = 5 * 60 * 1000;
const ALLOWED_ORIGINS = new Set([
  'https://then00b21.github.io',
  'http://localhost:5500',
  'http://127.0.0.1:5500'
]);
let cachedData = null;
let cachedAt = 0;
let pendingRequest = null;
let cachedValorantData = null;
let cachedValorantAt = 0;
let pendingValorantRequest = null;

class UpstreamError extends Error {
  constructor(source, status) {
    super(`${source} returned HTTP ${status}`);
    this.source = source;
    this.status = status;
  }
}

class ConfigurationError extends Error {}

async function fetchJson(url, source, options = {}) {
  const response = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new UpstreamError(source, response.status);
  return response.json();
}

async function loadRankData() {
  const leaderboard = await fetchJson(
    `https://statlocker.gg/api/leaderboard/get-ranked-badge/${ACCOUNT_ID}`,
    'statlocker'
  );
  if (typeof leaderboard.found !== 'boolean' ||
      (leaderboard.found &&
        (typeof leaderboard.region !== 'string' ||
          !Number.isInteger(leaderboard.position) ||
          leaderboard.position < 1))) {
    throw new Error('Statlocker returned invalid leaderboard data');
  }

  return {
    leaderboardLabel: leaderboard.found
      ? `${leaderboard.region} #${leaderboard.position}`
      : 'Not ranked on Statlocker',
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

async function loadValorantData(apiKey) {
  if (!apiKey) throw new ConfigurationError('HenrikDev API key is not configured');

  const profileUrl = new URL(
    'https://api.henrikdev.xyz/valorant/v3/mmr/na/pc/N00b/MKW'
  );
  const profileResponse = await fetchJson(profileUrl, 'henrikdev', {
    headers: { Authorization: apiKey }
  });
  const profile = profileResponse.data;
  if (!profile || !profile.current || !profile.current.tier) {
    throw new Error('HenrikDev returned invalid rank data');
  }

  const tierCandidates = [profile.peak && profile.peak.tier, profile.current.tier];
  if (Array.isArray(profile.seasonal)) {
    for (const season of profile.seasonal) {
      if (season && season.end_tier) tierCandidates.push(season.end_tier);
    }
  }

  const validTiers = tierCandidates.filter(tier =>
    tier && Number.isInteger(tier.id) && typeof tier.name === 'string'
  );
  if (validTiers.length === 0) {
    throw new Error('HenrikDev returned no usable rank tiers');
  }
  const highestTier = validTiers.reduce((highest, tier) =>
    tier.id > highest.id ? tier : highest
  );

  const catalog = await fetchJson(
    'https://valorant-api.com/v1/competitivetiers',
    'valorant_api'
  );
  if (!Array.isArray(catalog.data)) {
    throw new Error('VALORANT rank asset catalog was invalid');
  }

  const normalizeTierName = name => name.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const normalizedHighestTierName = normalizeTierName(highestTier.name);
  let rankAsset = null;
  for (let index = catalog.data.length - 1; index >= 0; index--) {
    const tierSet = catalog.data[index];
    if (!Array.isArray(tierSet.tiers)) continue;
    rankAsset = tierSet.tiers.find(tier =>
      tier.tier === highestTier.id &&
      typeof tier.tierName === 'string' &&
      normalizeTierName(tier.tierName) === normalizedHighestTierName &&
      typeof tier.largeIcon === 'string'
    );
    if (rankAsset) break;
  }
  if (!rankAsset) {
    throw new Error(`No VALORANT rank image found for ${highestTier.name} (${highestTier.id})`);
  }

  return {
    rankName: highestTier.name,
    rankImageUrl: rankAsset.largeIcon,
    updatedAt: new Date().toISOString()
  };
}

async function getValorantData(apiKey) {
  if (cachedValorantData && Date.now() - cachedValorantAt < CACHE_TTL_MS) {
    return cachedValorantData;
  }
  if (pendingValorantRequest) return pendingValorantRequest;

  pendingValorantRequest = loadValorantData(apiKey);
  try {
    cachedValorantData = await pendingValorantRequest;
    cachedValorantAt = Date.now();
    return cachedValorantData;
  } finally {
    pendingValorantRequest = null;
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
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    const isDeadlockEndpoint = url.pathname === '/api/deadlock/player';
    const isValorantEndpoint = url.pathname === '/api/valorant/player';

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

    if (!isDeadlockEndpoint && !isValorantEndpoint) {
      return jsonResponse({ error: 'not_found' }, 404, origin);
    }
    if (request.method !== 'GET') {
      return jsonResponse({ error: 'method_not_allowed' }, 405, origin);
    }

    try {
      const data = isDeadlockEndpoint
        ? await getRankData()
        : await getValorantData(env.HENRIK_API_KEY);
      return jsonResponse(data, 200, origin);
    } catch (error) {
      console.error('Rank Worker error', error);
      if (error instanceof ConfigurationError) {
        return jsonResponse({ error: 'missing_api_key' }, 503, origin);
      }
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
