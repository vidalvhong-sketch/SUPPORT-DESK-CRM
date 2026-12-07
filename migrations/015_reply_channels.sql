-- Which way a reply went: the channel of a logged chat/text/call reply, and forwards to other addresses.
alter table messages add column channel text check (channel in ('email','chat','sms','call'));
alter table messages add column kind text not null default 'message' check (kind in ('message','forward'));
