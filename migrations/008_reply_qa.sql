-- After-reply QA: link each QA check to the reply that was sent and whether issues were overridden.
alter table policy_checks add column outcome text check (outcome in ('sent', 'sent_with_issues'));
alter table policy_checks add column message_id int references messages(id) on delete set null;
alter table branding add column reply_qa boolean not null default true;
