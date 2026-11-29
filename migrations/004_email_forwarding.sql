-- Email forwarding: each store gets <inbound_key>@INBOUND_DOMAIN; replies go out by the store's SMTP.
alter table stores add column inbound_key text;
update stores set inbound_key =
  coalesce(nullif(trim(both '-' from left(regexp_replace(lower(name), '[^a-z0-9]+', '-', 'g'), 20)), ''), 'store')
  || '-' || substr(md5(random()::text || id::text), 1, 6);
alter table stores alter column inbound_key set default ('store-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8));
alter table stores alter column inbound_key set not null;
create unique index stores_inbound_key_uq on stores (lower(inbound_key));
alter table inboxes drop constraint inboxes_provider_check;
alter table inboxes add constraint inboxes_provider_check check (provider in ('google', 'imap', 'forward'));
