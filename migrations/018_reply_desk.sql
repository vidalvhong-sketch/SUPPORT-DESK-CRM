-- Reply Desk: standing instructions ("saved rules") and past replies the AI follows for style.
create table reply_rules (
  id serial primary key, client_id int not null default 1 references clients(id),
  store_id int references stores(id) on delete cascade, text text not null,
  created_by int references users(id) on delete set null, created_at timestamptz not null default now()
);
create table reply_examples (
  id serial primary key, client_id int not null default 1 references clients(id),
  store_id int references stores(id) on delete cascade, customer_text text not null, reply_text text not null,
  created_by int references users(id) on delete set null, created_at timestamptz not null default now()
);
