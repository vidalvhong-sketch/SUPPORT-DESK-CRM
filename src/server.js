import { config } from './config.js';
import { getPool } from './db/pool.js';
import { createApp } from './app.js';
import { realGoogle } from './integrations/google.js';
import { realMail } from './mail/real.js';
import { startPoller } from './mail/poller.js';
import { startCsatJob } from './csat/job.js';

const pool = getPool(config.DATABASE_URL);
const env = process.env;
const google = realGoogle({ ...env, PUBLIC_URL: config.PUBLIC_URL });
const mail = realMail(google);
const app = createApp({ pool, env, google, mail });
app.listen(config.PORT, () => console.log(`Support Desk listening on ${config.PORT}`));
if (env.DISABLE_POLLER !== 'true') startPoller({ pool, mail });
startCsatJob({ pool, mail, env: { ...env, PUBLIC_URL: config.PUBLIC_URL } });
