-- Each store's Telnyx phone number (E.164, e.g. +13125550100): texts and calls to it open that store's tickets.
alter table stores add column phone_number text;
create unique index stores_phone_uq on stores (phone_number) where phone_number is not null;
-- Telnyx retries a webhook if we were slow: the same text must not be saved twice.
create unique index messages_telnyx_uq on messages (client_id, provider_message_id) where provider_message_id like 'telnyx:%';
