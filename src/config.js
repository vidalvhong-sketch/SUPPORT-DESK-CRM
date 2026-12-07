export function loadConfig(env = process.env) {
  return {
    NODE_ENV: env.NODE_ENV || 'development',
    PORT: Number(env.PORT || 3000),
    DATABASE_URL: env.DATABASE_URL,
    SECRET_KEY: env.SECRET_KEY,
    SESSION_SECRET: env.SESSION_SECRET || 'dev-only-secret',
    GOOGLE_CLIENT_ID: env.GOOGLE_CLIENT_ID || '',
    GOOGLE_CLIENT_SECRET: env.GOOGLE_CLIENT_SECRET || '',
    PUBLIC_URL: env.PUBLIC_URL || 'http://localhost:3000',
    ANTHROPIC_API_KEY: env.ANTHROPIC_API_KEY || '',
    ANTHROPIC_MODEL: env.ANTHROPIC_MODEL || 'claude-sonnet-5-5',
    BOOTSTRAP_ADMIN_EMAIL: env.BOOTSTRAP_ADMIN_EMAIL || '',
    RESET_2FA_EMAIL: env.RESET_2FA_EMAIL || '',
    SEND_MODE: env.SEND_MODE === 'live' ? 'live' : 'draft',
    SERVICE_READ_ONLY: env.SERVICE_READ_ONLY === 'true',
  };
}
export const config = loadConfig();
