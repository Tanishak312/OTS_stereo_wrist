-- A third capture setup: UMI grippers ("UMI mono head + wrist grippers", capture_setup 'umi').
-- Run after 016_intended_use.sql, BEFORE importing data/ots_episodes_umi.csv and BEFORE the code
-- that offers it. Safe to re-run. No existing row is changed.
--
--   1. capture_setup may be 'umi' on requests and episodes.
--   2. A UMI request's delivery_format says what it ships.
--   3. Its free sample goes out like head + wrist's: the first email says it's being prepared
--      (the request stays Pending delivery), and an admin later emails a shared bucket's keys,
--      which makes it Sent. Which setups do this is also `sample: "bucket"` in src/lib/catalog.ts;
--      the two must agree.

-- ---------------------------------------------------------------- 1. capture_setup

-- The checks were written inline (001, 003), so Postgres named them <table>_capture_setup_check.
-- Drop whatever check on the column exists, by definition rather than by name, then add one.
do $$
declare c record;
begin
  for c in
    select con.conrelid::regclass as tbl, con.conname
      from pg_constraint con
     where con.contype = 'c'
       and con.conrelid in ('public.ots_requests'::regclass, 'public.ots_episodes'::regclass)
       and pg_get_constraintdef(con.oid) ilike '%capture_setup%'
  loop
    execute format('alter table %s drop constraint %I', c.tbl, c.conname);
  end loop;
end;
$$;

alter table public.ots_requests
  add constraint ots_requests_capture_setup_check check (capture_setup in ('ego', 'head_wrist', 'umi'));
alter table public.ots_episodes
  add constraint ots_episodes_capture_setup_check check (capture_setup in ('ego', 'head_wrist', 'umi'));

-- ---------------------------------------------------------------- 2. delivery_format

create or replace function public.ots_requests_delivery_format()
returns trigger
language plpgsql
as $$
begin
  if new.capture_setup = 'head_wrist' then
    new.delivery_format := 'Head + left/right wrist MP4s (synced)';
  elsif new.capture_setup = 'umi' then
    new.delivery_format := 'Mono head + left/right gripper MP4s, IMU + calibration';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------- 3. samples from a shared bucket

-- The setups whose free sample is a shared bucket, not a Drive link (catalog.ts `sample: "bucket"`).
create or replace function public.ots_sample_by_bucket(p_setup text)
returns boolean
language sql
immutable
as $$ select p_setup in ('head_wrist', 'umi') $$;

-- The automatic email (as in 015). Only a sample that really got its link becomes Sent.
create or replace function public.ots_record_customer_email(p_token text, p_email_id text, p_error text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r       public.ots_requests;
  v_err   text := left(nullif(trim(p_error), ''), 500);
  v_sent  boolean;
begin
  select * into r from public.ots_requests where token = p_token for update;
  if not found then
    raise exception 'Request % was not found.', p_token using errcode = 'P0002';
  end if;
  if r.customer_emailed_at is not null and not public.is_ots_admin() then
    return;
  end if;

  if v_err is not null then
    update public.ots_requests set customer_email_error = v_err, updated_at = now() where id = r.id;
    return;
  end if;

  v_sent := r.kind = 'sample' and not public.ots_sample_by_bucket(r.capture_setup) and r.status = 'submitted';

  update public.ots_requests
     set customer_emailed_at  = now(),
         customer_email_id    = left(p_email_id, 200),
         customer_email_error = null,
         status               = case when v_sent then 'sample_sent' else r.status end,
         updated_at           = now()
   where id = r.id;

  if v_sent then
    insert into public.ots_request_events (request_id, from_status, to_status, note, actor, actor_email)
    values (r.id, r.status, 'sample_sent', 'Google Drive link emailed', auth.uid(),
            (select email from auth.users where id = auth.uid()));
  end if;
end;
$$;

-- After an admin's email has gone out (as in 015). A dataset becomes Access sent, a bucket
-- sample (head + wrist, UMI) becomes Sent. Sending again is allowed (say, a new key).
create or replace function public.ots_record_access_sent(p_token text, p_bucket text, p_access_key_id text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r      public.ots_requests;
  v_to   text;
  v_mail text;
begin
  if not public.is_ots_admin() then
    raise exception 'Only OTS admins can record bucket access.' using errcode = '42501';
  end if;

  select * into r from public.ots_requests where token = p_token for update;
  if not found or not (r.kind = 'dataset' or (r.kind = 'sample' and public.ots_sample_by_bucket(r.capture_setup))) then
    raise exception 'No dataset or bucket sample request %.', p_token using errcode = 'P0002';
  end if;
  if r.status not in ('submitted', 'in_review', 'approved', 'sample_sent') then
    raise exception 'Request % is % and cannot be given access.', p_token, r.status using errcode = '22023';
  end if;

  v_to := case when r.kind = 'sample' then 'sample_sent' else 'approved' end;
  select email into v_mail from auth.users where id = auth.uid();

  update public.ots_requests
     set status         = v_to,
         access_bucket  = p_bucket,
         access_key_id  = p_access_key_id,
         access_sent_at = now(),
         reviewed_by    = auth.uid(),
         reviewed_at    = now(),
         updated_at     = now()
   where id = r.id;

  insert into public.ots_request_events (request_id, from_status, to_status, note, actor, actor_email)
  values (r.id, r.status, v_to, format('Bucket access emailed: %s', p_bucket), auth.uid(), v_mail);
end;
$$;

notify pgrst, 'reload schema';

-- Check after importing data/ots_episodes_umi.csv (expect umi: 1456 episodes, 488.5 h):
--   select capture_setup, sum(episodes) episodes, round(sum(seconds) / 3600.0, 1) hours
--     from public.ots_inventory_cells group by 1 order by 1;
