'use strict';
const crypto = require('node:crypto');

// Header: «t=<unix-sekunder>,v1=<hex>». Signaturen dekker «t.<rå body>», og Hub sjekker den.
function signHubPayload(secret, body, timestamp = Math.floor(Date.now() / 1000)) {
    const signature = crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
    return `t=${timestamp},v1=${signature}`;
}

module.exports = { signHubPayload };
