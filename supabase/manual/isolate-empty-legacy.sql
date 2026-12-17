-- Only the 18 unused legacy tables. Never alter active shop data or role
-- grants. Fail closed if the preflight no longer describes the installation.
DO $isolate$
declare item text; occupied boolean;
begin
  if to_regclass('aislework.fitting_jobs') is null then raise exception 'Private deployment required'; end if;
  foreach item in array array['consent_records', 'couple_media', 'couple_sessions', 'credit_transactions', 'dress_media', 'dresses', 'generated_assets', 'leads', 'lookbook_dresses', 'lookbooks', 'organizations', 'owner_credentials', 'owner_login_tokens', 'owner_sessions', 'reactions', 'upload_intents', 'venue_media', 'venues'] loop
    execute format('lock table public.%I in access exclusive mode nowait',item);
    execute format('select exists(select from public.%I limit 1)',item) into occupied;
    if occupied or exists(select 1 from pg_policies where schemaname='public' and tablename=item) then
      raise exception 'Legacy preflight changed, aborting';
    end if;
    execute format('alter table public.%I enable row level security',item);
  end loop;
end $isolate$;
