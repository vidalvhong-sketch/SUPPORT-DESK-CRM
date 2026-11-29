-- When a ticket was closed (for resolution time); cleared when it is reopened.
alter table tickets add column closed_at timestamptz;
update tickets set closed_at = updated_at where status = 'closed';
create or replace function tickets_closed_at() returns trigger language plpgsql as $$
begin
  if NEW.status <> 'closed' then
    NEW.closed_at := null;
  elsif TG_OP = 'INSERT' then
    NEW.closed_at := coalesce(NEW.closed_at, now());
  elsif OLD.status <> 'closed' then
    NEW.closed_at := now();
  end if;
  return NEW;
end $$;
create trigger tickets_closed_at before insert or update on tickets for each row execute function tickets_closed_at();
create index tickets_closed_idx on tickets (client_id, closed_at);
create index tickets_created_idx on tickets (client_id, created_at);

-- Customer satisfaction surveys, one per ticket.
create table csat_surveys (
  id serial primary key, client_id int not null default 1 references clients(id),
  ticket_id int not null unique references tickets(id) on delete cascade,
  token text not null unique,
  agent_id int references users(id) on delete set null,
  customer_email text,
  status text not null default 'sent' check (status in ('sent', 'answered')),
  rating int check (rating between 1 and 5),
  comment text,
  sent_at timestamptz not null default now(),
  answered_at timestamptz,
  created_at timestamptz not null default now()
);
create index csat_answered_idx on csat_surveys (client_id, answered_at);

alter table branding add column csat_enabled boolean not null default false;
alter table branding add column csat_delay_minutes int not null default 60 check (csat_delay_minutes between 0 and 10080);
alter table branding add column csat_enabled_at timestamptz;
