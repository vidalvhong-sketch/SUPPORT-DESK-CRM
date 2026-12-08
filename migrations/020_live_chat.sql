-- Live chat bubble on the stores' websites: per-store switch, greeting and public key; one session per visitor conversation.
alter table stores add column chat_enabled boolean not null default false;
alter table stores add column chat_key text;
alter table stores add column chat_greeting text not null default '';
create unique index stores_chat_key_uq on stores (chat_key) where chat_key is not null;
create table chat_sessions (
  id serial primary key, client_id int not null default 1 references clients(id),
  store_id int not null references stores(id) on delete cascade, ticket_id int not null references tickets(id) on delete cascade,
  token_hash text not null unique, page text, created_at timestamptz not null default now(), last_seen_at timestamptz not null default now()
);
create index chat_sessions_ticket_idx on chat_sessions (ticket_id);
