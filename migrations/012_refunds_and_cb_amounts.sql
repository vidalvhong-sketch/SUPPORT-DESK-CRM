-- Refunds logged by agents on tickets (for daily refund monitoring).
create table refunds (
  id serial primary key, client_id int not null default 1 references clients(id),
  ticket_id int not null references tickets(id) on delete cascade,
  amount numeric(12, 2) not null check (amount > 0), currency text not null default 'USD',
  type text not null default 'refund' check (type in ('refund', 'store_credit')),
  reason text check (reason in ('damaged', 'not_received', 'wrong_item', 'late_delivery', 'quality', 'changed_mind', 'subscription', 'goodwill', 'other')),
  order_name text, note text,
  created_by int references users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index refunds_ticket_idx on refunds (ticket_id);
create index refunds_created_idx on refunds (client_id, created_at);

-- Chargeback results in money: what was recovered and what was lost (including fees).
alter table dispute_cases add column amount_won numeric(12, 2) check (amount_won >= 0);
alter table dispute_cases add column amount_lost numeric(12, 2) check (amount_lost >= 0);
update dispute_cases set amount_won = amount where status = 'won';
update dispute_cases set amount_lost = amount where status in ('lost', 'accepted');
