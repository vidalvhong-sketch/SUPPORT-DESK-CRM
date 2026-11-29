import { generateSecret, generateURI, verify } from 'otplib';
import QRCode from 'qrcode';

export function newSecret() { return generateSecret(); }

export async function enrolment(secret, label, issuer) {
  const otpauthUrl = generateURI({ secret, label, issuer });
  return { otpauthUrl, qrDataUrl: await QRCode.toDataURL(otpauthUrl) };
}

export async function checkCode(secret, code) {
  const token = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(token)) return { valid: false };
  try {
    const r = await verify({ secret, token, epochTolerance: 30 });
    return r.valid ? { valid: true, timeStep: Number(r.timeStep) } : { valid: false };
  } catch { return { valid: false }; }
}
