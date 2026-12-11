'use strict';

// Vercel's CDN empties its cache on every deploy, so long s-maxage values are
// safe for files that only change through a deploy. Browsers get shorter
// lifetimes because these file names are not content-hashed.
const ASSET_CACHE = 'public, max-age=604800, s-maxage=31536000, stale-while-revalidate=86400';
const CODE_CACHE = 'public, max-age=3600, s-maxage=31536000, stale-while-revalidate=86400';
// Content edited in the admin (Firestore): the CDN serves it for a minute and
// refreshes it in the background, browsers always ask again.
const CONTENT_CACHE = 'public, max-age=0, s-maxage=60, stale-while-revalidate=86400';

const ASSET_EXT = /\.(?:avif|webp|png|jpe?g|gif|svg|ico|woff2?|ttf|otf|mp4|webm|pdf)$/i;
const CODE_EXT = /\.(?:css|js|mjs|json|map)$/i;

function setStaticCacheHeaders(res, filePath) {
  const file = String(filePath || '');
  if (ASSET_EXT.test(file)) res.setHeader('Cache-Control', ASSET_CACHE);
  else if (CODE_EXT.test(file)) res.setHeader('Cache-Control', CODE_CACHE);
}

module.exports = { setStaticCacheHeaders, ASSET_CACHE, CODE_CACHE, CONTENT_CACHE };
