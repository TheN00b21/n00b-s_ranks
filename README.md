# N00b's Ranks Website
I made a website that displays all of my gaming rankings 

Hope you like it!

The Deadlock card gets your regional leaderboard place from Statlocker and the current rank and badge from the [Deadlock API](https://api.deadlock-api.com/docs). The GitHub Pages site calls a Cloudflare Worker at `/api/deadlock/player` for the leaderboard place; the browser calls the Deadlock API directly for rank and badge data. Both APIs are refreshed every five minutes.

The VALORANT card gets the highest rank available in the profile (peak rank first, then current and seasonal end ranks) from HenrikDev and matches its tier to an image from [VALORANT-API.com](https://valorant-api.com/). Create an API key in the [HenrikDev dashboard](https://api.henrikdev.xyz/dashboard/) and add it as the `HENRIK_API_KEY` secret to the `n00b-deadlock-rank-api` Worker in Cloudflare. Do not put this key in the website or repository. The image refreshes every five minutes.

To deploy the Worker on Cloudflare's free tier:

1. Create a Cloudflare API token with **Workers Scripts: Edit** permission and copy your account ID.
2. Add repository Actions secrets named `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.
3. Push changes to `worker/` or `wrangler.jsonc` on `main`, or run **Deploy Deadlock rank Worker** manually from the Actions tab.
4. Copy the `workers.dev` URL from the deployment log. In `index.html`, replace `YOUR_ACCOUNT_SUBDOMAIN` in `workerEndpoint` with your Cloudflare Workers subdomain, then commit that change.

The Worker allows requests from `https://then00b21.github.io` and the standard local Live Server origins. Add any custom site origin to `ALLOWED_ORIGINS` in `worker/index.js`. Cloudflare's Workers Free plan currently includes 100,000 requests per day; see [Cloudflare Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) for current limits.

For local development with Express, run `npm start` and use `http://localhost:3000`. GitHub Pages itself remains static and does not run Express.
