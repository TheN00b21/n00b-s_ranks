const express = require('express');
const fetch = require('node-fetch');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

// Simple in-memory cache
const cache = new Map();
const CACHE_TTL_MS = 30 * 1000; // 30 seconds
const DEADLOCK_ACCOUNT_ID = '1120217832';
const DEADLOCK_CACHE_TTL_MS = 5 * 60 * 1000;

app.use(express.static(path.join(__dirname)));

app.get('/api/deadlock/player', async (req, res) => {
  try {
    const key = `deadlock:player:${DEADLOCK_ACCOUNT_ID}`;
    const now = Date.now();

    if (cache.has(key)) {
      const { ts, data } = cache.get(key);
      if (now - ts < DEADLOCK_CACHE_TTL_MS) {
        return res.json(data);
      }
    }

    const [rankResponse, leaderboardResponse] = await Promise.all([
      fetch(
        `https://api.deadlock-api.com/v1/players/${DEADLOCK_ACCOUNT_ID}/rank`,
        { timeout: 10000 }
      ),
      fetch(
        `https://statlocker.gg/api/leaderboard/get-ranked-badge/${DEADLOCK_ACCOUNT_ID}`,
        { timeout: 10000 }
      )
    ]);
    if (!rankResponse.ok) {
      return res.status(502).json({
        error: 'upstream_error',
        source: 'deadlock_api',
        status: rankResponse.status
      });
    }
    if (!leaderboardResponse.ok) {
      return res.status(502).json({
        error: 'upstream_error',
        source: 'statlocker',
        status: leaderboardResponse.status
      });
    }

    const rank = await rankResponse.json();
    if (!Number.isInteger(rank.rank) || !Number.isInteger(rank.subrank) ||
        rank.rank < 0 || rank.subrank < 0 || rank.subrank > 6) {
      return res.status(502).json({ error: 'invalid_upstream_response' });
    }

    const leaderboard = await leaderboardResponse.json();
    if (typeof leaderboard.found !== 'boolean' ||
        (leaderboard.found &&
          (typeof leaderboard.region !== 'string' ||
            !Number.isInteger(leaderboard.position) ||
            leaderboard.position < 1))) {
      return res.status(502).json({ error: 'invalid_upstream_response' });
    }

    const assetResponse = await fetch(
      `https://api.deadlock-api.com/v1/assets/ranks/${rank.rank}`,
      { timeout: 10000 }
    );
    if (!assetResponse.ok) {
      return res.status(502).json({ error: 'upstream_error', status: assetResponse.status });
    }

    const rankAsset = await assetResponse.json();
    if (typeof rankAsset.name !== 'string' || !rankAsset.images) {
      return res.status(502).json({ error: 'invalid_upstream_response' });
    }

    const subrankImage = rankAsset.images[`large_subrank${rank.subrank}_webp`];
    const rankImageUrl = rank.subrank > 0 && typeof subrankImage === 'string'
      ? subrankImage
      : rankAsset.images.large_webp;
    if (typeof rankImageUrl !== 'string') {
      return res.status(502).json({ error: 'invalid_upstream_response' });
    }

    const subrankNumerals = ['', 'I', 'II', 'III', 'IV', 'V', 'VI'];
    const data = {
      leaderboardLabel: leaderboard.found
        ? `${leaderboard.region} #${leaderboard.position}`
        : 'Not ranked on Statlocker',
      rankBadgeLabel: `${rankAsset.name}${rank.subrank > 0 ? ` ${subrankNumerals[rank.subrank]}` : ''}`,
      rankImageUrl,
      updatedAt: new Date().toISOString()
    };

    cache.set(key, { ts: now, data });
    res.json(data);
  } catch (err) {
    console.error('Deadlock API proxy error', err);
    res.status(500).json({ error: 'proxy_error' });
  }
});

app.get('/api/rwfc/player/:fc', async (req, res) => {
  try {
    const fc = req.params.fc;
    const key = `player:${fc}`;
    const now = Date.now();

    if (cache.has(key)) {
      const { ts, data } = cache.get(key);
      if (now - ts < CACHE_TTL_MS) {
        return res.json(data);
      }
    }

    const apiUrl = `https://rwfc.net/api/leaderboard/player/${fc}`;
    const r = await fetch(apiUrl, { timeout: 10000 });
    if (!r.ok) return res.status(502).json({ error: 'upstream_error', status: r.status });
    const json = await r.json();

    cache.set(key, { ts: now, data: json });
    res.json(json);
  } catch (err) {
    console.error('Proxy error', err);
    res.status(500).json({ error: 'proxy_error' });
  }
});

app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));
