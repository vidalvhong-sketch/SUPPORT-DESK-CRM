-- Every ticket gets its own number (1001, 1002, …), shown as #1001 and searchable.
create sequence ticket_number_seq start 1001;
alter table tickets add column number int;
update tickets t set number = n.num from (select id, nextval('ticket_number_seq') num from (select id from tickets order by id) o) n where n.id = t.id;
alter table tickets alter column number set default nextval('ticket_number_seq');
alter table tickets alter column number set not null;
alter sequence ticket_number_seq owned by tickets.number;
create unique index tickets_number_uq on tickets (client_id, number);
