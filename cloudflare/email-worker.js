// Cloudflare Email Worker: receives mail for *@INBOUND_DOMAIN and posts it to the Support Desk.
// Variables (Worker → Settings → Variables): DESK_URL = https://<your-desk>/inbound/email, INBOUND_SECRET = same value as in Railway (encrypt it).
export default {
  async email(message, env) {
    const raw = await new Response(message.raw).arrayBuffer();
    let res;
    try {
      res = await fetch(env.DESK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'message/rfc822', 'X-Inbound-Secret': env.INBOUND_SECRET, 'X-Envelope-To': message.to },
        body: raw,
      });
    } catch (e) {
      throw new Error(`desk unreachable: ${e.message}`); // a thrown error fails delivery, so the email is not silently lost
    }
    if (res.status === 404) return message.setReject('Unknown support address');
    if (res.status >= 500 || res.status === 423) throw new Error(`desk returned ${res.status}`);
  },
};
