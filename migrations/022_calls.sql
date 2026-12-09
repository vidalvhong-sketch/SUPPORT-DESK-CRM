-- Calls through Telnyx: each agent's browser phone login, each incoming call, and the agent phones it rang.
alter table users add column telnyx_credential_id text;
alter table users add column telnyx_sip_username text;
create table calls (
  id serial primary key, client_id int not null default 1 references clients(id),
  ticket_id int references tickets(id) on delete set null, store_id int references stores(id) on delete set null,
  inbound_ccid text not null unique, from_number text, status text not null default 'new' check (status in ('new','ringing','answered','voicemail','missed','ended')),
  answered_by int references users(id) on delete set null, started_at timestamptz not null default now(), answered_at timestamptz, ended_at timestamptz
);
create table call_legs (
  id serial primary key, client_id int not null default 1 references clients(id), call_id int not null references calls(id) on delete cascade, ccid text not null unique,
  user_id int references users(id) on delete set null, state text not null default 'ringing' check (state in ('ringing','bridged','ended','cancelled'))
);
