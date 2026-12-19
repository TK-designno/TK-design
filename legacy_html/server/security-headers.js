'use strict';

// Security headers for every response. Vercel already sends HSTS.
// frame-ancestors lets Hub show the site in its previews, but stops other
// sites from framing it (clickjacking). No script/style CSP yet: the site
// loads inline scripts, the Hub consent banner, chat and analytics.
const SECURITY_HEADERS = {
  'Content-Security-Policy': "frame-ancestors 'self' https://hub.tk-design.no",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
};

function securityHeaders(req, res, next) {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
  next();
}

module.exports = { securityHeaders, SECURITY_HEADERS };
