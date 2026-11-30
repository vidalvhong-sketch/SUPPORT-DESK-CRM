-- Agent status (online, break, meeting, unavailable, back office), last time the desk was open, and a status time log.
alter table users add column work_status text not null default 'online' check (work_status in ('online', 'break', 'meeting', 'unavailable', 'back_office'));
alter table users add column work_status_since timestamptz not null default now();
alter table users add column last_seen_at timestamptz;

create table status_log (
  id serial primary key, client_id int not null default 1 references clients(id),
  user_id int not null references users(id) on delete cascade,
  status text not null check (status in ('online', 'break', 'meeting', 'unavailable', 'back_office')),
  started_at timestamptz not null default now(), ended_at timestamptz
);
create index status_log_user_idx on status_log (user_id, started_at);
create unique index status_log_one_open on status_log (user_id) where ended_at is null;
