-- Live updates: every ticket/message/note change notifies listeners on channel desk_events.
create or replace function desk_notify() returns trigger language plpgsql as $$
begin
  if TG_TABLE_NAME = 'tickets' then
    perform pg_notify('desk_events', json_build_object('kind', 'ticket', 'clientId', NEW.client_id, 'ticketId', NEW.id,
      'created', TG_OP = 'INSERT', 'status', NEW.status, 'storeId', NEW.store_id, 'assigneeId', NEW.assignee_id,
      'prevAssigneeId', case when TG_OP = 'UPDATE' then OLD.assignee_id else null end)::text);
  elsif TG_TABLE_NAME = 'messages' then
    perform pg_notify('desk_events', json_build_object('kind', 'message', 'clientId', NEW.client_id, 'ticketId', NEW.ticket_id,
      'direction', NEW.direction, 'sentBy', NEW.sent_by)::text);
  elsif TG_TABLE_NAME = 'notes' then
    perform pg_notify('desk_events', json_build_object('kind', 'note', 'clientId', NEW.client_id, 'ticketId', NEW.ticket_id,
      'authorId', NEW.author_id)::text);
  end if;
  return NEW;
end $$;
create trigger tickets_notify after insert or update on tickets for each row execute function desk_notify();
create trigger messages_notify after insert on messages for each row execute function desk_notify();
create trigger notes_notify after insert on notes for each row execute function desk_notify();
