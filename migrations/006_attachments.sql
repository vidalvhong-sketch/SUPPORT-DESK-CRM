-- Files on email messages (incoming photos/receipts and files agents attach to replies).
create table attachments (
  id serial primary key, client_id int not null default 1 references clients(id),
  message_id int not null references messages(id) on delete cascade,
  filename text not null, content_type text not null, size int not null,
  inline boolean not null default false, content_id text,
  data bytea, too_large boolean not null default false,
  created_at timestamptz not null default now()
);
create index attachments_message_idx on attachments (message_id);
