-- Folders: move tickets into Escalation, Urgent, Spam or your own folders. A ticket is in at most one folder.
-- hide_from_inbox (Spam): its tickets leave Open / Pending / Unassigned / All and show only in the folder.
create table folders (
  id serial primary key, client_id int not null default 1 references clients(id),
  name text not null, color text not null default '#6B7280', hide_from_inbox boolean not null default false,
  position int not null default 0, created_at timestamptz not null default now()
);
create unique index folders_name_uq on folders (client_id, lower(name));
alter table tickets add column folder_id int references folders(id) on delete set null;
create index tickets_folder_idx on tickets (folder_id) where folder_id is not null;
insert into folders (name, color, hide_from_inbox, position) values ('Escalation', '#C4320A', false, 1), ('Urgent', '#EF6820', false, 2), ('Spam', '#6B7280', true, 3);
