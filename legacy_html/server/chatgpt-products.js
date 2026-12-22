'use strict';

// Product feed for ChatGPT (OpenAI business profile → «Use a hosted URL»).
// Spec: https://developers.openai.com/commerce/specs/file-upload/products
// The packages and prices are read from the «Våre pakker og priser» section
// in index.html (with what is published from Hub) on every request, so the feed always matches the website.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const SITE = 'https://www.tk-design.no';
const BRAND = 'TK-design';

// Fixed per package: id, landing page and image. Name, description,
// price and features come from index.html.
const PACKAGES = {
    1: { id: 'tkd-enkel-nettside', url: '/webdesign', image: '/img/project/mandal-preview.jpg', from: false },
    2: { id: 'tkd-middels-nettside', url: '/webdesign', image: '/img/project/real_hkm_desktop.jpg', from: false },
    3: { id: 'tkd-avansert-nettside', url: '/webdesign', image: '/img/project/Kudos%20Regnskap.png', from: true },
    4: { id: 'tkd-some-innlegg', url: '/sosiale-medier', image: '/img/grafisk/media_1786269259892.jpg', from: true },
};
const SUPPORT = { id: 'tkd-supportavtale', url: '/support-og-vedlikehold', image: '/img/og/tk-design-deling.png' };

function text(html) {
    return String(html || '')
        .replace(/<[^>]*>/g, ' ')
        .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
        .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
        .replace(/\s+/g, ' ').trim();
}

function i18n(html, key) {
    const re = new RegExp(`data-i18n="${key.replace(/\./g, '\\.')}"[^>]*>([\\s\\S]*?)</`, 'i');
    const m = html.match(re);
    return m ? text(m[1]) : '';
}

// «7 000», «250–500», «Fra 1 000,-» → lowest whole number in NOK.
function lowestAmount(raw) {
    const nums = String(raw).replace(/(\d)[\s.\u00a0](?=\d{3}\b)/g, '$1').match(/\d+/g);
    if (!nums) return null;
    const n = Math.min(...nums.map(Number));
    return Number.isFinite(n) && n > 0 ? n : null;
}

function features(html, prefix) {
    const out = [];
    for (let i = 1; i <= 8; i++) {
        const f = i18n(html, `${prefix}${i}`);
        if (f) out.push(f);
    }
    return out;
}

function buildItems(indexHtml) {
    const section = (indexHtml.match(/<section id="pricing"[\s\S]*?<\/section>/) || [''])[0];
    const items = [];

    for (const [n, cfg] of Object.entries(PACKAGES)) {
        const name = i18n(section, `pricing.p${n}_name`);
        const desc = i18n(section, `pricing.p${n}_desc`);
        const priceBlock = (section.split(`data-i18n="pricing.p${n}_name"`)[1] || '')
            .match(/<span class="price"[^>]*>([^<]+)<\/span>[\s\S]*?<span class="vat">([^<]+)<\/span>/);
        const amount = priceBlock && lowestAmount(priceBlock[1]);
        if (!name || !amount) continue;
        const unit = priceBlock[2].includes('per innlegg') ? ' per innlegg' : '';
        const isRange = /[–-]/.test(priceBlock[1]);
        const priceText = `${cfg.from && !isRange ? 'fra ' : ''}kr ${priceBlock[1].trim()}${unit} inkl. mva.`;
        items.push({ cfg, name, desc, amount, priceText, feats: features(section, `pricing.p${n}_f`) });
    }

    const supportName = i18n(indexHtml, 'pricing.support_title');
    const supportAmount = lowestAmount(i18n(indexHtml, 'pricing.support_price'));
    if (supportName && supportAmount) {
        items.push({
            cfg: SUPPORT,
            name: supportName,
            desc: i18n(indexHtml, 'pricing.support_main_desc'),
            amount: supportAmount,
            priceText: `fra kr ${supportAmount.toLocaleString('nb-NO')} per måned inkl. mva.`,
            feats: features(indexHtml, 'pricing.support_feat'),
        });
    }

    return items.map(({ cfg, name, desc, amount, priceText, feats }) => ({
        item_id: cfg.id,
        title: name.includes(BRAND) ? name : `${name} – ${BRAND}`,
        description: [desc, feats.length ? `Inkluderer: ${feats.join(', ')}.` : '', `Pris: ${priceText}`,
            'Tjeneste levert av TK-design i Moss for bedrifter i hele Norge.']
            .filter(Boolean).join(' '),
        url: SITE + cfg.url,
        brand: BRAND,
        seller_name: BRAND,
        seller_url: SITE,
        image_url: SITE + cfg.image,
        price: `${amount.toFixed(2)} NOK`,
        availability: 'in_stock',
        condition: 'new',
        target_countries: ['NO'],
        store_country: 'NO',
    }));
}

function toJsonl(items) {
    return items.map(item => JSON.stringify(item)).join('\n') + '\n';
}

// `asShown` gives the page with the texts and prices that are published from Hub (page-edits.js).
function register(app, rootDir, asShown = html => html) {
    // OpenAI's hosted-URL importer requires gzip-compressed JSONL (.jsonl.gz);
    // the plain .jsonl is kept for reading in a browser.
    app.get(['/chatgpt-products.jsonl', '/chatgpt-products.jsonl.gz'], async (req, res) => {
        try {
            const html = await asShown(fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8'));
            const items = buildItems(html);
            if (!items.length) throw new Error('no packages found in index.html');
            res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=3600');
            if (req.path.endsWith('.gz')) {
                res.setHeader('Content-Type', 'application/gzip');
                res.setHeader('Content-Disposition', 'inline; filename="chatgpt-products.jsonl.gz"');
                return res.send(zlib.gzipSync(Buffer.from(toJsonl(items), 'utf8')));
            }
            res.setHeader('Content-Type', 'application/jsonl; charset=utf-8');
            res.send(toJsonl(items));
        } catch (err) {
            console.error('[chatgpt-products]', err.message);
            res.status(500).type('text/plain').send('Feed unavailable');
        }
    });
}

module.exports = { register, buildItems, toJsonl, lowestAmount };
