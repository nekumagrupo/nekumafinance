-- CASA AI Board: isolated, opt-in read-only device sharing.
-- Apply in STAGING only until integration/security tests have passed.
begin;
create schema if not exists casa_board_private;
revoke all on schema casa_board_private from public, anon, authenticated;
grant usage on schema casa_board_private to anon, authenticated;
create table if not exists casa_board_private.casa_board_links (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  source_id text not null,
  include_calendar boolean not null default false,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  snapshot jsonb not null,
  source_updated_at timestamptz not null,
  published_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 days')
);
alter table casa_board_private.casa_board_links enable row level security;
create index if not exists casa_board_links_user_household_idx on casa_board_private.casa_board_links(user_id,household_id);
create index if not exists casa_board_links_household_idx on casa_board_private.casa_board_links(household_id);
revoke all on casa_board_private.casa_board_links from public, anon, authenticated;

-- Explicit account ownership, not merely membership in the same household.
-- Legacy local, unclaimed sources must be claimed in Nekuma before linking.
create or replace function casa_board_private.casa_board_owns_source(h uuid, u uuid, s text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.household_members m
    join public.app_states a on a.household_id = m.household_id
    cross join lateral jsonb_array_elements(coalesce(a.state->'incomeSources','[]'::jsonb)) i
    where m.household_id = h and m.user_id = u
      and (m.role='owner' or public.paid_family_active(h))
      and exists (select 1 from auth.users au where au.id=u)
      and not exists (select 1 from public.commercial_account_controls c where c.user_id=u and c.blocked)
      and i->>'id' = s
      and coalesce(nullif(i->>'ownerId',''),i->>'createdBy') = u::text
      and coalesce(i->>'type','factory') in ('factory','salary')
  );
$$;

-- Reject fields other than the explicitly shared values. The projection is
-- computed by the existing Nekuma salary engine, never by the Board.
create or replace function casa_board_private.casa_board_valid_snapshot(p jsonb, calendar_allowed boolean)
returns boolean language plpgsql immutable set search_path = ''
as $$
declare item jsonb;
begin
  if p is null or jsonb_typeof(p) <> 'object' or octet_length(p::text) > 40000
     or (p - 'version' - 'calendar' - 'salaries') <> '{}'::jsonb
     or p->'version' is distinct from '1'::jsonb
     or jsonb_typeof(p->'calendar') is distinct from 'array'
     or jsonb_typeof(p->'salaries') is distinct from 'array' then return false; end if;
  if jsonb_array_length(p->'calendar') > 400 or jsonb_array_length(p->'salaries') > 13
     or (not calendar_allowed and jsonb_array_length(p->'calendar') <> 0) then return false; end if;
  for item in select value from jsonb_array_elements(p->'calendar') loop
    if jsonb_typeof(item) <> 'object' or (item - 'date' - 'shift') <> '{}'::jsonb
      or jsonb_typeof(item->'date') is distinct from 'string'
      or coalesce(item->>'date','') !~ '^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
      or coalesce(item->>'shift','') not in ('day','night','off','forcedOff','unknown')
    then return false; end if;
  end loop;
  for item in select value from jsonb_array_elements(p->'salaries') loop
    if jsonb_typeof(item) <> 'object' or (item - 'paymentMonth' - 'net' - 'currency' - 'status') <> '{}'::jsonb
       or jsonb_typeof(item->'paymentMonth') is distinct from 'string'
       or coalesce(item->>'paymentMonth','') !~ '^\d{4}-(0[1-9]|1[0-2])$'
       or coalesce(item->>'status','') not in ('estimated','unconfigured') then return false; end if;
    if item->>'status' = 'estimated' then
      if jsonb_typeof(item->'net') is distinct from 'number' or coalesce(item->>'currency','') not in ('JPY','BRL','USD','EUR') then return false; end if;
      if (item->>'net')::numeric < 0 or (item->>'net')::numeric > 100000000000 then return false; end if;
    else
      if item->'net' is distinct from 'null'::jsonb or item->'currency' is distinct from 'null'::jsonb then return false; end if;
    end if;
  end loop;
  return true;
end;
$$;

create or replace function casa_board_private.casa_board_link(p_household uuid,p_source text,p_calendar boolean,p_token_hash text,p_snapshot jsonb,p_source_updated_at timestamptz)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare result uuid;
begin
  if auth.uid() is null or p_calendar is null or p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$'
     or not casa_board_private.casa_board_owns_source(p_household,auth.uid(),p_source)
     or not casa_board_private.casa_board_valid_snapshot(p_snapshot,p_calendar)
     or not exists (select 1 from public.app_states a where a.household_id=p_household and a.updated_at=p_source_updated_at)
  then raise exception 'CASA_BOARD_LINK_REJECTED'; end if;
  insert into casa_board_private.casa_board_links(household_id,user_id,source_id,include_calendar,token_hash,snapshot,source_updated_at)
  values(p_household,auth.uid(),p_source,p_calendar,p_token_hash,p_snapshot,p_source_updated_at) returning id into result;
  return result;
end;
$$;

create or replace function casa_board_private.casa_board_list(p_household uuid)
returns table(id uuid,source_id text,include_calendar boolean,published_at timestamptz,expires_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select l.id,l.source_id,l.include_calendar,l.published_at,l.expires_at
  from casa_board_private.casa_board_links l
  where l.user_id=auth.uid() and l.household_id=p_household and l.expires_at>now()
    and casa_board_private.casa_board_owns_source(l.household_id,l.user_id,l.source_id);
$$;

create or replace function casa_board_private.casa_board_publish(p_link uuid,p_snapshot jsonb,p_source_updated_at timestamptz)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  update casa_board_private.casa_board_links l
    set snapshot=p_snapshot,source_updated_at=p_source_updated_at,published_at=now()
    where l.id=p_link and l.user_id=auth.uid() and l.expires_at>now()
      and casa_board_private.casa_board_owns_source(l.household_id,l.user_id,l.source_id)
      and casa_board_private.casa_board_valid_snapshot(p_snapshot,l.include_calendar)
      and exists(select 1 from public.app_states a where a.household_id=l.household_id and a.updated_at=p_source_updated_at)
      and l.source_updated_at <= p_source_updated_at;
  return found;
end;
$$;

create or replace function casa_board_private.casa_board_revoke(p_link uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  delete from casa_board_private.casa_board_links where id=p_link and user_id=auth.uid();
  return found;
end;
$$;

-- The only anonymous RPC: a random 256-bit device secret permits reading
-- exactly one opted-in source. No Supabase account session leaves Nekuma.
create or replace function casa_board_private.casa_board_read(p_token text)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare result jsonb;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return null; end if;
  select jsonb_build_object('snapshot', l.snapshot,'publishedAt',l.published_at,'expiresAt',l.expires_at,
    'stale',a.updated_at is distinct from l.source_updated_at)
  into result from casa_board_private.casa_board_links l join public.app_states a on a.household_id=l.household_id
  where l.token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex') and l.expires_at>now()
    and casa_board_private.casa_board_owns_source(l.household_id,l.user_id,l.source_id);
  return result;
end;
$$;
revoke all on function casa_board_private.casa_board_owns_source(uuid,uuid,text) from public,anon,authenticated;
revoke all on function casa_board_private.casa_board_valid_snapshot(jsonb,boolean) from public,anon,authenticated;
revoke all on function casa_board_private.casa_board_link(uuid,text,boolean,text,jsonb,timestamptz) from public,anon,authenticated;
revoke all on function casa_board_private.casa_board_list(uuid) from public,anon,authenticated;
revoke all on function casa_board_private.casa_board_publish(uuid,jsonb,timestamptz) from public,anon,authenticated;
revoke all on function casa_board_private.casa_board_revoke(uuid) from public,anon,authenticated;
revoke all on function casa_board_private.casa_board_read(text) from public,anon,authenticated;
grant execute on function casa_board_private.casa_board_link(uuid,text,boolean,text,jsonb,timestamptz) to authenticated;
grant execute on function casa_board_private.casa_board_list(uuid) to authenticated;
grant execute on function casa_board_private.casa_board_publish(uuid,jsonb,timestamptz) to authenticated;
grant execute on function casa_board_private.casa_board_revoke(uuid) to authenticated;
grant execute on function casa_board_private.casa_board_read(text) to anon,authenticated;
create or replace function public.casa_board_link(p_household uuid,p_source text,p_calendar boolean,p_token_hash text,p_snapshot jsonb,p_source_updated_at timestamptz)
returns uuid language sql security invoker set search_path = ''
as $$ select casa_board_private.casa_board_link(p_household,p_source,p_calendar,p_token_hash,p_snapshot,p_source_updated_at); $$;
revoke all on function public.casa_board_link(uuid,text,boolean,text,jsonb,timestamptz) from public,anon,authenticated;
grant execute on function public.casa_board_link(uuid,text,boolean,text,jsonb,timestamptz) to authenticated;
create or replace function public.casa_board_list(p_household uuid)
returns table(id uuid,source_id text,include_calendar boolean,published_at timestamptz,expires_at timestamptz) language sql security invoker set search_path = ''
as $$ select * from casa_board_private.casa_board_list(p_household); $$;
revoke all on function public.casa_board_list(uuid) from public,anon,authenticated;
grant execute on function public.casa_board_list(uuid) to authenticated;
create or replace function public.casa_board_publish(p_link uuid,p_snapshot jsonb,p_source_updated_at timestamptz)
returns boolean language sql security invoker set search_path = ''
as $$ select casa_board_private.casa_board_publish(p_link,p_snapshot,p_source_updated_at); $$;
revoke all on function public.casa_board_publish(uuid,jsonb,timestamptz) from public,anon,authenticated;
grant execute on function public.casa_board_publish(uuid,jsonb,timestamptz) to authenticated;
create or replace function public.casa_board_revoke(p_link uuid)
returns boolean language sql security invoker set search_path = ''
as $$ select casa_board_private.casa_board_revoke(p_link); $$;
revoke all on function public.casa_board_revoke(uuid) from public,anon,authenticated;
grant execute on function public.casa_board_revoke(uuid) to authenticated;
create or replace function public.casa_board_read(p_token text)
returns jsonb language sql security invoker set search_path = ''
as $$ select casa_board_private.casa_board_read(p_token); $$;
revoke all on function public.casa_board_read(text) from public,anon,authenticated;
grant execute on function public.casa_board_read(text) to anon,authenticated;
commit;
