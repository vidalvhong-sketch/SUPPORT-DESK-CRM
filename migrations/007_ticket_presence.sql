-- Who has a ticket open right now (heartbeat every ~10 s; older than 30 s counts as gone).
create table ticket_presence (
  client_id int not null default 1 references clients(id),
  ticket_id int not null references tickets(id) on delete cascade,
  user_id int not null references users(id) on delete cascade,
  typing boolean not null default false,
  seen_at timestamptz not null default now(),
  primary key (ticket_id, user_id)
);
