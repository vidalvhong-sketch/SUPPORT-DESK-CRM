create table failed_messages (
  id serial primary key, client_id int not null default 1 references clients(id),
  inbox_id int references inboxes(id) on delete cascade, provider_message_id text, rfc_message_id text,
  error text, created_at timestamptz not null default now()
);
alter table users add column totp_fails int not null default 0;
alter table users add column totp_locked_until timestamptz;
alter table users add column totp_last_step bigint;
