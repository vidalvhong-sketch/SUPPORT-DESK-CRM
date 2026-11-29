-- Shopify Dev Dashboard apps (2026+) use a client ID and secret instead of a static shpat_ token.
-- Shopify is optional per store, so the address can be blank until it is connected.
alter table stores alter column shop_domain drop not null;
alter table stores add column shopify_client_id text;
alter table stores add column shopify_client_secret_enc text;
