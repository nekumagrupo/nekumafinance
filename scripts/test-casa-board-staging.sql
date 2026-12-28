-- Staging only; disposable fixtures, rolled back.
begin;
insert into auth.users(id,email,created_at) values
('0caba001-24ed-4490-a641-f52f34e8d001','casa-fixture-a@example.invalid',now()),
('0caba001-24ed-4490-a641-f52f34e8d002','casa-fixture-b@example.invalid',now());
insert into public.households(id,name,invite_code) values
('0caba001-24ed-4490-a641-f52f34e8d011','CASA disposable fixture A','CASATEST-A'),
('0caba001-24ed-4490-a641-f52f34e8d012','CASA disposable fixture B','CASATEST-B');
insert into public.household_members(household_id,user_id,role) values
('0caba001-24ed-4490-a641-f52f34e8d011','0caba001-24ed-4490-a641-f52f34e8d001','owner'),
('0caba001-24ed-4490-a641-f52f34e8d012','0caba001-24ed-4490-a641-f52f34e8d002','owner');
insert into public.app_states(household_id,state,updated_by,updated_at) values
('0caba001-24ed-4490-a641-f52f34e8d011','{"incomeSources":[{"id":"fixture-a","ownerId":"0caba001-24ed-4490-a641-f52f34e8d001","type":"factory"}]}','0caba001-24ed-4490-a641-f52f34e8d001','2026-12-28T00:00:00Z'),
('0caba001-24ed-4490-a641-f52f34e8d012','{"incomeSources":[{"id":"fixture-b","ownerId":"0caba001-24ed-4490-a641-f52f34e8d002","type":"factory"}]}','0caba001-24ed-4490-a641-f52f34e8d002','2026-12-28T00:00:00Z');
set local role authenticated;
set local request.jwt.claims='{"sub":"0caba001-24ed-4490-a641-f52f34e8d001","role":"authenticated"}';
do $$
declare snap jsonb:='{"version":1,"calendar":[{"date":"2027-01-04","shift":"day"},{"date":"2027-01-05","shift":"forcedOff"}],"salaries":[{"paymentMonth":"2027-01","net":230000,"currency":"JPY","status":"estimated"}]}';
declare h uuid:='0caba001-24ed-4490-a641-f52f34e8d011';
declare v timestamptz:='2026-12-28T00:00:00Z';
declare token text:=repeat('a',64);
declare link uuid;
begin
 if has_table_privilege(current_user,'casa_board_private.casa_board_links','SELECT') then raise exception 'FAIL direct table access'; end if;
 link:=public.casa_board_link(h,'fixture-a',true,encode(sha256(convert_to(token,'UTF8')),'hex'),snap,v);
 if link is null then raise exception 'FAIL link'; end if;
 perform set_config('casa.test_link',link::text,true);
 if (select count(*) from public.casa_board_list(h))<>1 then raise exception 'FAIL link list'; end if;
 if not public.casa_board_publish(link,snap,v) then raise exception 'FAIL publish'; end if;
 if public.casa_board_publish(link,snap||'{"bankBalance":1}'::jsonb,v) then raise exception 'FAIL extra data accepted'; end if;
 begin
   perform public.casa_board_link('0caba001-24ed-4490-a641-f52f34e8d012','fixture-b',true,repeat('b',64),snap,v);
   raise exception 'FAIL other account source accepted';
 exception when raise_exception then if sqlerrm<>'CASA_BOARD_LINK_REJECTED' then raise;end if;end;
end $$;
set local request.jwt.claims='{"sub":"0caba001-24ed-4490-a641-f52f34e8d002","role":"authenticated"}';
do $$
begin
 if public.casa_board_revoke(current_setting('casa.test_link')::uuid) then raise exception 'FAIL another user revoked link';end if;
 if (select count(*) from public.casa_board_list('0caba001-24ed-4490-a641-f52f34e8d011'))<>0 then raise exception 'FAIL another user listed link';end if;
end $$;
reset role;
set local role anon;
set local request.jwt.claims='{"role":"anon"}';
do $$
declare got jsonb;
begin
 if has_table_privilege(current_user,'casa_board_private.casa_board_links','SELECT') then raise exception 'FAIL anonymous direct read';end if;
 if has_function_privilege(current_user,'public.casa_board_link(uuid,text,boolean,text,jsonb,timestamptz)','EXECUTE') then raise exception 'FAIL anonymous link permission';end if;
 if public.casa_board_read(repeat('b',64)) is not null then raise exception 'FAIL invalid token';end if;
 got:=public.casa_board_read(repeat('a',64));
 if got->'snapshot'->'salaries'->0->>'net' is distinct from '230000' then raise exception 'FAIL read with token';end if;
 if got->>'stale' is distinct from 'false' then raise exception 'FAIL initial stale';end if;
end $$;
reset role;
update public.app_states set updated_at='2026-12-28T00:01:00Z' where household_id='0caba001-24ed-4490-a641-f52f34e8d011';
set local role anon;
do $$ begin if public.casa_board_read(repeat('a',64))->>'stale' is distinct from 'true' then raise exception 'FAIL stale flag';end if;end $$;
reset role;
set local role authenticated;
set local request.jwt.claims='{"sub":"0caba001-24ed-4490-a641-f52f34e8d001","role":"authenticated"}';
do $$ begin if not public.casa_board_revoke(current_setting('casa.test_link')::uuid) then raise exception 'FAIL revoke';end if;end $$;
reset role;
set local role anon;
do $$ begin if public.casa_board_read(repeat('a',64)) is not null then raise exception 'FAIL revoked token';end if;end $$;
reset role;
rollback;
select 'PASS: scope, roles, stale detection, revocation; fixtures rolled back' as result;
