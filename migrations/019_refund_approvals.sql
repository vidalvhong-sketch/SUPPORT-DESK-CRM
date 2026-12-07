-- Store managers approve or decline refunds agents ask about. A refund now has a status:
-- logged (agent logged it directly) and refunded (approved, then paid out) count in totals; requested/approved/declined do not.
alter table users drop constraint users_role_check;
alter table users add constraint users_role_check check (role in ('admin', 'agent', 'observer', 'chargeback', 'manager'));
alter table refunds add column status text not null default 'logged' check (status in ('logged', 'requested', 'approved', 'declined', 'refunded'));
alter table refunds add column decided_by int references users(id) on delete set null;
alter table refunds add column decided_at timestamptz;
alter table refunds add column decision_note text;
alter table refunds add column refunded_at timestamptz;
alter table refunds add column refunded_by int references users(id) on delete set null;
create index refunds_status_idx on refunds (client_id, status);
