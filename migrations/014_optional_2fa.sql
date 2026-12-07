-- Authenticator 2FA becomes an admin setting. Off by default: Google sign-in (with the approved list) is enough.
alter table branding add column require_2fa boolean not null default false;
