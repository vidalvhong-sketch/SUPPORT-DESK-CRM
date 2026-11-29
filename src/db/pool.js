import pg from 'pg';
export function getPool(url) {
  const ssl = /sslmode=require/.test(url || '') ? { rejectUnauthorized: false } : undefined;
  return new pg.Pool({ connectionString: url, ssl, max: 10 });
}
