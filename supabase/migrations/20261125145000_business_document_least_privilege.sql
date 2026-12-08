-- This historical migration may run before the reproducible table definition on a
-- fresh database. Apply the privilege tightening when the table already exists;
-- the later 20261125153000 migration repeats these grants after creating it.
do $$
begin
  if to_regclass('public.business_documents') is not null then
    execute 'revoke all on table public.business_documents from public, anon, authenticated';
    execute 'grant select, insert, update, delete on table public.business_documents to authenticated';
    execute 'grant all on table public.business_documents to service_role';
  end if;
end;
$$;
