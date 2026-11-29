import { config } from './config.js';
import { getPool } from './db/pool.js';
import { createApp } from './app.js';

const pool = getPool(config.DATABASE_URL);
const app = createApp({ pool, env: process.env });
app.listen(config.PORT, () => console.log(`Support Desk listening on ${config.PORT}`));
