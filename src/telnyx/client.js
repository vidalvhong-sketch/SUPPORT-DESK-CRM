import crypto from 'node:crypto';

// Checks Telnyx's webhook signature: Ed25519 over "{timestamp}|{raw body}", with the account's public key (base64), at most 5 minutes old.
export function verifyTelnyx({ raw, timestamp, signature, publicKey, now = Date.now() }) {
  if (!raw || !timestamp || !signature || !publicKey) return false;
  const at = Number(timestamp);
  if (!Number.isFinite(at) || Math.abs(now / 1000 - at) > 300) return false;
  try {
    const key = crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(publicKey, 'base64').toString('base64url') }, format: 'jwk' });
    return crypto.verify(null, Buffer.concat([Buffer.from(`${timestamp}|`), Buffer.from(raw)]), key, Buffer.from(signature, 'base64'));
  } catch { return false; }
}

// Minimal Telnyx REST client (fetch is injectable for tests).
export function telnyxApi({ apiKey, fetchImpl = fetch }) {
  async function call(method, path, body) {
    const res = await fetchImpl(`https://api.telnyx.com${path}`, {
      method, headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' }, body: body ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(json?.errors?.[0]?.detail || `Telnyx ${res.status}`); e.status = res.status; e.telnyx = json; throw e; }
    return json;
  }
  return { call, ready: !!apiKey };
}
