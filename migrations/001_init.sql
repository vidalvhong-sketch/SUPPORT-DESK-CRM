create table clients (id serial primary key, name text not null);
insert into clients (id, name) values (1, 'Purenyx');
select setval('clients_id_seq', 1);

create table users (
  id serial primary key, client_id int not null default 1 references clients(id),
  email text not null, name text not null default '',
  role text not null default 'agent' check (role in ('admin','agent','observer')),
  approved boolean not null default false,
  totp_secret_enc text, totp_enabled boolean not null default false,
  theme text not null default 'light' check (theme in ('light','dark','coffee')),
  text_size text not null default 'normal' check (text_size in ('small','normal','large')),
  created_at timestamptz not null default now()
);
create unique index users_email_uq on users (client_id, lower(email));

create table branding (
  client_id int primary key references clients(id),
  company_name text not null default 'Support Desk',
  accent text not null default '#0B6E64',
  logo bytea, logo_type text, background bytea, background_type text
);
insert into branding (client_id) values (1);

create table stores (
  id serial primary key, client_id int not null default 1 references clients(id),
  name text not null, shop_domain text not null, shopify_token_enc text,
  signature text not null default '', created_at timestamptz not null default now()
);

create table inboxes (
  id serial primary key, client_id int not null default 1 references clients(id),
  store_id int not null unique references stores(id) on delete cascade,
  provider text not null check (provider in ('google','imap')),
  address text not null, google_refresh_token_enc text,
  imap_host text, imap_port int, smtp_host text, smtp_port int, username text, password_enc text,
  sync_cursor text, last_sync_at timestamptz, last_error text
);

create table customers (
  id serial primary key, client_id int not null default 1 references clients(id),
  email text not null, name text not null default ''
);
create unique index customers_email_uq on customers (client_id, lower(email));

create table tickets (
  id serial primary key, client_id int not null default 1 references clients(id),
  store_id int references stores(id), customer_id int references customers(id),
  channel text not null default 'email' check (channel in ('email','call','chat','sms')),
  subject text not null default '',
  status text not null default 'open' check (status in ('open','pending','closed')),
  priority text not null default 'normal' check (priority in ('low','normal','high','urgent')),
  assignee_id int references users(id), tags text[] not null default '{}',
  provider_thread_id text, last_message_at timestamptz not null default now(),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index tickets_queue_idx on tickets (client_id, status, last_message_at desc);

create table messages (
  id serial primary key, client_id int not null default 1 references clients(id),
  ticket_id int not null references tickets(id) on delete cascade,
  direction text not null check (direction in ('in','out')),
  from_addr text, to_addr text, body_text text not null default '',
  rfc_message_id text, in_reply_to text, provider_message_id text,
  sent_by int references users(id), mode text, created_at timestamptz not null default now()
);
create unique index messages_rfc_uq on messages (client_id, rfc_message_id);

create table notes (
  id serial primary key, client_id int not null default 1 references clients(id),
  ticket_id int not null references tickets(id) on delete cascade,
  author_id int references users(id), body text not null, created_at timestamptz not null default now()
);

create table macros (
  id serial primary key, client_id int not null default 1 references clients(id),
  store_id int references stores(id) on delete cascade, name text not null, body text not null
);

create table policies (
  id serial primary key, client_id int not null default 1 references clients(id),
  store_id int not null references stores(id) on delete cascade,
  section text not null, body text not null default '', updated_at timestamptz not null default now(),
  unique (store_id, section)
);

create table policy_checks (
  id serial primary key, client_id int not null default 1 references clients(id),
  ticket_id int references tickets(id) on delete cascade,
  kind text not null check (kind in ('guidance','qa')),
  input jsonb, result jsonb, created_by int references users(id), created_at timestamptz not null default now()
);

create table audit_log (
  id serial primary key, client_id int not null default 1 references clients(id),
  user_id int references users(id), action text not null, detail jsonb, created_at timestamptz not null default now()
);

create table "session" ("sid" varchar not null collate "default", "sess" json not null, "expire" timestamp(6) not null);
alter table "session" add constraint "session_pkey" primary key ("sid");
create index "IDX_session_expire" on "session" ("expire");
