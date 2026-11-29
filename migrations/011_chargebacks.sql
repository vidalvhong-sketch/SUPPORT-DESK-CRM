-- Chargeback team: a limited access level plus a dispute case per ticket (status, amount, notes, history).
alter table users drop constraint users_role_check;
alter table users add constraint users_role_check check (role in ('admin', 'agent', 'observer', 'chargeback'));

create table dispute_cases (
  id serial primary key, client_id int not null default 1 references clients(id),
  ticket_id int not null unique references tickets(id) on delete cascade,
  status text not null default 'new' check (status in ('new', 'pending_docs', 'docs_submitted', 'under_review', 'won', 'lost', 'accepted')),
  amount numeric(12, 2) check (amount >= 0), currency text,
  reason text check (reason in ('fraud', 'not_received', 'not_as_described', 'duplicate', 'subscription', 'credit_not_processed', 'other')),
  due_date date, order_name text,
  outcome_at timestamptz, updated_by int references users(id) on delete set null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index dispute_cases_status_idx on dispute_cases (client_id, status);

create table dispute_notes (
  id serial primary key, client_id int not null default 1 references clients(id),
  case_id int not null references dispute_cases(id) on delete cascade,
  author_id int references users(id) on delete set null, body text not null,
  created_at timestamptz not null default now()
);

create table dispute_events (
  id serial primary key, client_id int not null default 1 references clients(id),
  case_id int not null references dispute_cases(id) on delete cascade,
  from_status text, to_status text not null, by_id int references users(id) on delete set null,
  created_at timestamptz not null default now()
);
