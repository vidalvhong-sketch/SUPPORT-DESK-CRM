import crypto from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import { decrypt } from '../lib/crypto.js';

export const MAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.modify';

export function signState(storeId, secret) {
  const mac = crypto.createHmac('sha256', secret).update(String(storeId)).digest('base64url');
  return `${storeId}.${mac}`;
}
export function readState(state, secret) {
  const [id, mac] = String(state || '').split('.');
  if (!id || !mac) return null;
  const good = signState(id, secret).split('.')[1];
  if (mac.length !== good.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(good))) return null;
  return Number(id);
}

export function realGoogle(env) {
  const redirect = `${env.PUBLIC_URL}/auth/google-mail/callback`;
  const signIn = new OAuth2Client(env.GOOGLE_CLIENT_ID);
  const mailClient = () => new OAuth2Client(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, redirect);
  return {
    async verifyIdToken(credential) {
      const ticket = await signIn.verifyIdToken({ idToken: credential, audience: env.GOOGLE_CLIENT_ID });
      const p = ticket.getPayload();
      if (!p.email_verified) throw new Error('email not verified');
      return { email: p.email, name: p.name || '' };
    },
    mailConsentUrl(state) {
      return mailClient().generateAuthUrl({ access_type: 'offline', prompt: 'consent', scope: [MAIL_SCOPE], state });
    },
    async exchangeMailCode(code) {
      const c = mailClient();
      const { tokens } = await c.getToken(code);
      c.setCredentials(tokens);
      const res = await c.request({ url: 'https://gmail.googleapis.com/gmail/v1/users/me/profile' });
      return { refreshToken: tokens.refresh_token, email: res.data.emailAddress };
    },
    async accessToken(inbox) {
      const c = mailClient();
      c.setCredentials({ refresh_token: decrypt(inbox.google_refresh_token_enc) });
      const { token } = await c.getAccessToken();
      return token;
    },
  };
}
