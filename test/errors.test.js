import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp, loginAs } from './helpers.js';
import { ingestMessage } from '../src/mail/ingest.js';

test('removing a store that has tickets is refused with 409, not a crash', async () => {
  const { app, pool, close } = await buildApp();
  await pool.query("insert into stores (id, name, shop_domain) values (1,'Purenyx','p.myshopify.com')");
  await ingestMessage(pool, { clientId: 1, storeId: 1, direction: 'in', rfcMessageId: '<a@x>', providerMessageId: 'a', from: { email: 'm@x.com', name: 'M' }, to: 'x', subject: 's', text: 't', date: new Date() });
  const admin = await loginAs(app, 'admin');
  const res = await admin.delete('/api/stores/1');
  assert.equal(res.status, 409);
  assert.deepEqual(res.body, { error: 'in_use' });
  await close();
});

test('an unexpected database error returns 500 json instead of hanging', async () => {
  const { app, pool, close } = await buildApp();
  const admin = await loginAs(app, 'admin');
  await pool.query('drop table macros cascade');
  const res = await admin.get('/api/macros');
  assert.equal(res.status, 500);
  assert.deepEqual(res.body, { error: 'server_error' });
  await close();
});
