'use strict';
// Oppstartsskjema for nye nettsidekunder (/oppstart).
// Tar imot filer én og én (holder hver forespørsel under Vercels grense), lagrer svaret
// i Firestore, varsler Thomas på e-post og sender en signert kopi til Hub når
// HUB_INTAKE_SECRET er satt. Ingenting her svarer kunden eller publiserer noe.

const crypto = require('node:crypto');
const multer = require('multer');

const COLLECTION = 'onboardingForms';
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_FILES = 40;
const FILE_KINDS = new Set(['logo', 'bilder', 'ansatte']);
const ALLOWED_TYPES = /^(image\/(jpeg|png|webp|gif|heic|heif|svg\+xml)|application\/pdf)$/;
const UPLOAD_ID = /^[a-f0-9-]{36}$/;

// Felt med maks lengde. Alt annet i forespørselen ignoreres.
const TEXT_FIELDS = {
    bedrift: 200, orgnr: 20, navn: 200, epost: 200, tlf: 40, epost_side: 200, epost_skjema: 200,
    adresse: 300, apningstider: 1000, tjenester: 5000, mal: 2000, partnere: 2000, om: 5000,
    erfaring: 300, omrade: 300, inspirasjon: 2000, farger: 500, faq: 8000, facebook: 300,
    instagram: 300, google: 300, domene: 200, domene_hos: 200, admin: 1000, annet: 3000,
    font_stil: 60, font_navn: 200
};
const LABELS = {
    bedrift: 'Bedrift', orgnr: 'Org.nr', navn: 'Kontaktperson', epost: 'E-post', tlf: 'Telefon på nettsiden',
    epost_side: 'E-post på nettsiden', epost_skjema: 'Skjema sendes til', adresse: 'Adresse',
    apningstider: 'Åpningstider', tjenester: 'Tjenester', mal: 'Hva besøkende skal gjøre', partnere: 'Partnere og godkjenninger',
    om: 'Om bedriften', erfaring: 'Erfaring', omrade: 'Område', inspirasjon: 'Nettsider de liker', farger: 'Stil', font_stil: 'Skrifttype', font_navn: 'Bestemt font',
    faq: 'Spørsmål og svar', facebook: 'Facebook', instagram: 'Instagram', google: 'Google-profil', domene: 'Domene',
    domene_hos: 'Domene registrert hos', admin: 'Skal kunne logge inn', annet: 'Annet'
};
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const clean = (value, max) => String(value ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function normalizeSubmission(body) {
    const input = body && typeof body === 'object' ? body : {};
    const fields = {};
    for (const [key, max] of Object.entries(TEXT_FIELDS)) {
        const value = clean(input[key], max);
        if (value) fields[key] = value;
    }
    fields.epost = (fields.epost || '').toLowerCase();
    const staff = (Array.isArray(input.ansatte) ? input.ansatte : []).slice(0, 30)
        .map(p => ({ navn: clean(p?.navn, 200), rolle: clean(p?.rolle, 200) }))
        .filter(p => p.navn || p.rolle);
    const uploadId = String(input.uploadId || '');
    const files = (Array.isArray(input.filer) ? input.filer : []).slice(0, MAX_FILES)
        .filter(f => f && typeof f.path === 'string' && f.path.startsWith(`oppstart/${uploadId}/`) && !f.path.includes('..'))
        .map(f => ({ kind: FILE_KINDS.has(f.kind) ? f.kind : 'bilder', name: clean(f.name, 200), path: f.path, url: clean(f.url, 1000) }))
        .filter(f => /^https:\/\/firebasestorage\.googleapis\.com\//.test(f.url));
    const ROLES = ['Hovedfarge', 'Aksentfarge', 'Bakgrunn', 'Annen'];
    const colors = (Array.isArray(input.fargevalg) ? input.fargevalg : []).slice(0, 4)
        .filter(c => /^#[0-9a-f]{6}$/i.test(String(c?.hex || '')))
        .map(c => ({ hex: c.hex.toUpperCase(), rolle: ROLES.includes(c.rolle) ? c.rolle : 'Annen' }));
    const errors = [];
    if (!fields.bedrift) errors.push('Bedriftens navn mangler.');
    if (!fields.navn) errors.push('Navnet ditt mangler.');
    if (!EMAIL.test(fields.epost)) errors.push('E-postadressen er ikke gyldig.');
    if (input.samtykke !== true) errors.push('Du må godkjenne at vi kan lagre opplysningene.');
    if (uploadId && !UPLOAD_ID.test(uploadId)) errors.push('Ugyldig opplasting.');
    return {
        errors,
        value: { ...fields, ansatte: staff, fargevalg: colors, ansatte_samtykke: input.ansatte_samtykke === true, filer: files, samtykke: true }
    };
}

function signHubPayload(secret, body, timestamp = Math.floor(Date.now() / 1000)) {
    const signature = crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
    return `t=${timestamp},v1=${signature}`;
}

function notificationHtml(entry) {
    const rows = Object.keys(TEXT_FIELDS).filter(k => entry[k])
        .map(k => `<tr><td style="padding:8px 12px;color:#5a697d;vertical-align:top;white-space:nowrap">${LABELS[k]}</td><td style="padding:8px 12px;color:#11263c;white-space:pre-wrap">${escapeHtml(entry[k])}</td></tr>`).join('');
    const colors = entry.fargevalg.length ? `<p><b>Farger</b><br>${entry.fargevalg.map(c => `<span style="display:inline-block;width:14px;height:14px;border-radius:3px;vertical-align:middle;border:1px solid #ccc;background:${c.hex}"></span> ${escapeHtml(c.hex)} (${escapeHtml(c.rolle)})`).join('<br>')}</p>` : '';
    const staff = entry.ansatte.length ? `<p><b>Ansatte</b> (${entry.ansatte_samtykke ? 'har samtykket' : 'samtykke ikke bekreftet'}):<br>${entry.ansatte.map(p => escapeHtml(`${p.navn} – ${p.rolle}`)).join('<br>')}</p>` : '';
    const files = entry.filer.length ? `<p><b>Filer (${entry.filer.length})</b><br>${entry.filer.map(f => `<a href="${escapeHtml(f.url)}">${escapeHtml(f.name || f.path)}</a> (${escapeHtml(f.kind)})`).join('<br>')}</p>` : '';
    return `<div style="font-family:Arial,sans-serif;max-width:680px;margin:0 auto"><h1 style="color:#11263c;font-size:22px">Oppstartsskjema fra ${escapeHtml(entry.bedrift)}</h1><table style="border-collapse:collapse;width:100%;font-size:14px">${rows}</table>${colors}${staff}${files}</div>`;
}

function installOnboardingRoutes(app, deps) {
    const { createRateLimiter, uploadBufferToFirebaseStorage, upsertFirestoreDocument, hasFirebaseServerCredentials, getFetch } = deps;
    const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_BYTES, files: 1 } });
    const fileLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 60, message: 'For mange filer på kort tid. Vent litt og prøv igjen.' });
    const submitLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 5, message: 'Du har sendt skjemaet mange ganger på kort tid. Prøv igjen om 15 minutter.' });

    app.post('/api/oppstart/fil', fileLimiter, (req, res, next) => upload.single('file')(req, res, error => {
        if (!error) return next();
        const tooBig = error.code === 'LIMIT_FILE_SIZE';
        return res.status(tooBig ? 413 : 400).json({ success: false, error: tooBig ? 'Filen er større enn 8 MB.' : 'Kunne ikke lese filen.' });
    }), async (req, res) => {
        const uploadId = String(req.body?.uploadId || '');
        const kind = FILE_KINDS.has(req.body?.kind) ? req.body.kind : 'bilder';
        if (!UPLOAD_ID.test(uploadId)) return res.status(400).json({ success: false, error: 'Ugyldig opplasting.' });
        if (!req.file || !ALLOWED_TYPES.test(req.file.mimetype)) return res.status(400).json({ success: false, error: 'Last opp bilder (JPG, PNG, WebP, HEIC, SVG) eller PDF.' });
        try {
            const result = await uploadBufferToFirebaseStorage({ folder: `oppstart/${uploadId}`, originalName: req.file.originalname, mimeType: req.file.mimetype, buffer: req.file.buffer });
            return res.status(201).json({ success: true, file: { kind, name: clean(req.file.originalname, 200), path: result.fullPath, url: result.publicUrl } });
        } catch (error) {
            console.error('Onboarding upload failed:', error.message);
            return res.status(503).json({ success: false, error: 'Kunne ikke laste opp filen akkurat nå. Prøv igjen, eller send den på e-post.' });
        }
    });

    app.post('/api/oppstart', submitLimiter, async (req, res) => {
        if (clean(req.body?.website, 200)) return res.status(200).json({ success: true, ignored: true });
        const { errors, value } = normalizeSubmission(req.body);
        if (errors.length) return res.status(400).json({ success: false, error: errors.join(' ') });
        const id = crypto.randomUUID();
        const entry = { id, ...value, status: 'ny', kilde: 'tk-design.no/oppstart', created_at: new Date().toISOString() };
        const outcome = { saved: false, emailSent: false, hubSent: false };

        if (hasFirebaseServerCredentials()) {
            try { await upsertFirestoreDocument(COLLECTION, id, { ...entry, ansatte: JSON.stringify(entry.ansatte), fargevalg: JSON.stringify(entry.fargevalg), filer: JSON.stringify(entry.filer) }); outcome.saved = true; }
            catch (error) { console.error('Onboarding save failed:', error.message); }
        }

        const fetch = await getFetch();
        if (process.env.RESEND_API_KEY) {
            try {
                const response = await fetch('https://api.resend.com/emails', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.RESEND_API_KEY}` },
                    body: JSON.stringify({
                        from: process.env.RESEND_FROM_EMAIL || 'TK-design <onboarding@resend.dev>',
                        to: [String(process.env.CONTACT_TO_EMAIL || 'thomas@tk-design.no').trim()],
                        reply_to: entry.epost,
                        subject: `Oppstartsskjema fra ${entry.bedrift}`,
                        html: notificationHtml(entry)
                    })
                });
                outcome.emailSent = response.ok;
                if (!response.ok) console.error('Onboarding email failed:', response.status);
            } catch (error) { console.error('Onboarding email failed:', error.message); }
        }

        const secret = String(process.env.HUB_INTAKE_SECRET || '');
        if (secret.length >= 32) {
            try {
                const body = JSON.stringify(entry);
                const response = await fetch(process.env.HUB_INTAKE_URL || 'https://hub.tk-design.no/api/intake/onboarding', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'X-TK-Signature': signHubPayload(secret, body) },
                    body
                });
                outcome.hubSent = response.ok;
                if (!response.ok) console.error('Onboarding Hub forward failed:', response.status);
            } catch (error) { console.error('Onboarding Hub forward failed:', error.message); }
        }

        if (!outcome.saved && !outcome.emailSent && !outcome.hubSent) {
            return res.status(503).json({ success: false, error: 'Skjemaet kunne ikke leveres akkurat nå. Prøv igjen, eller send svarene til thomas@tk-design.no.' });
        }
        return res.status(201).json({ success: true, id, ...outcome });
    });
}

module.exports = { installOnboardingRoutes, normalizeSubmission, signHubPayload, COLLECTION };
