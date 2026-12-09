// Test-only server: real app + test DB, with Shopify and AI stubbed. Never used in production.
import { freshDb } from '../helpers.js';
import { createApp } from '../../src/app.js';
import { ingestMessage } from '../../src/mail/ingest.js';

const { pool } = await freshDb();
const shopifyFetch = async () => ({ ok: true, status: 200, json: async () => ({ data: { customers: { nodes: [{ displayName: 'Maria Santos', email: 'maria@example.com', numberOfOrders: '1', amountSpent: { amount: '60.25', currencyCode: 'USD' },
  orders: { nodes: [{ name: '#4821', createdAt: '2026-10-20T10:00:00Z', displayFinancialStatus: 'PAID', displayFulfillmentStatus: 'FULFILLED', totalPriceSet: { shopMoney: { amount: '60.25', currencyCode: 'USD' } },
    fulfillments: [{ deliveredAt: '2026-11-01T15:00:00Z', trackingInfo: [{ number: '1Z999', url: 'https://ups.com/1Z999' }] }], refunds: [], tags: [], note: null }] } }] } } }) });
const ai = { complete: async ({ json, prompt }) => (String(prompt).includes('Virtuality CRM Reply Desk') ? 'Hi Maria,\n\nThanks for your patience.\n\nKind regards,\nAna\n===CHECKS===\n- Confirm the order number' : json ? JSON.stringify({ policySection: 'Refunds', applies: 'Delivered 34 days ago, outside the 30-day window.', recommendedAction: 'Offer store credit.', confidence: 'high' }) : 'Hi Maria, we can offer store credit.') };
await pool.query("insert into stores (name, shop_domain, shopify_token_enc) values ('Purenyx','purenyx.myshopify.com',$1)", [(await import('../../src/lib/crypto.js')).encrypt('tok')]);
await pool.query("update branding set company_name='Purenyx Support'");
await pool.query("insert into policies (store_id, section, body) values (1,'Refunds','Refunds within 30 days of delivery; after that offer store credit.')");
await ingestMessage(pool, { clientId: 1, storeId: 1, direction: 'in', providerThreadId: 't1', providerMessageId: 'g1', rfcMessageId: '<a@x>', from: { email: 'maria@example.com', name: 'Maria Santos' }, to: 'support@purenyx.co', subject: 'Where is my order?', text: 'Hi, can I get a refund? <script>alert(1)</script>', date: new Date() });
// Stand-in for Telnyx's API: texts "send" and are remembered for the tests.
const telnyxSent = [];
const telnyxFetch = async (url, opts = {}) => {
  telnyxSent.push({ url, body: opts.body ? JSON.parse(opts.body) : null });
  if (url.endsWith('/token')) return { ok: true, status: 201, text: async () => 'fake.jwt', json: async () => ({}) };
  if (url.endsWith('/telephony_credentials')) return { ok: true, status: 201, json: async () => ({ data: { id: 'cred_1', sip_username: 'gencredtest' } }) };
  return { ok: true, status: 200, json: async () => ({ data: { id: 'msg_' + telnyxSent.length } }) };
};
const app = createApp({ pool, shopifyFetch, ai, mail: {}, telnyxFetch, env: { NODE_ENV: 'test', SEND_MODE: 'draft', TELNYX_API_KEY: 'KEYtest', TELNYX_CREDENTIAL_CONNECTION_ID: 'credconn' }, mountApi: (api) => api.get('/test/telnyx-sent', (req, res) => res.json(telnyxSent)) });
app.listen(4321, () => console.log('e2e server on 4321'));
