-- E-commerce workspaces show stores and Shopify; general workspaces show plain inboxes with no Shopify.
alter table branding add column business_type text not null default 'ecommerce' check (business_type in ('ecommerce', 'general'));
