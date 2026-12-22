'use strict';
// E-post fra skjemaene på tk-design.no sendes av TK-design Hub (Gmail, felles e-postmal).
// Innholdet signeres med HUB_INTAKE_SECRET, samme nøkkel som oppstartsskjemaet bruker.

const { signHubPayload } = require('./hub-signature');

const TIMEOUT_MS = 15000;

const configured = () => String(process.env.HUB_INTAKE_SECRET || '').length >= 32;

async function sendHubMail(fetch, payload) {
    if (!configured()) return { sent: false, reason: 'HUB_INTAKE_SECRET mangler i .env' };
    const body = JSON.stringify(payload);
    const response = await fetch(process.env.HUB_MAIL_URL || 'https://hub.tk-design.no/api/intake/site-mail', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-TK-Signature': signHubPayload(process.env.HUB_INTAKE_SECRET, body) },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS)
    });
    if (!response.ok) throw new Error(`Hub mail failed: ${response.status}`);
    return { sent: true };
}

module.exports = { sendHubMail, configured };
