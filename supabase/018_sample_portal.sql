-- Free samples of Head + wrist and UMI through a sign-in page instead of a shared bucket's keys.
-- Run after 017_umi_setup.sql, BEFORE the code that uses it. Safe to re-run. No existing row is changed.
--
--   1. When such a sample is requested, ots_sample_issue() makes a random password (kept only as a
--      bcrypt hash) and a random access id (the page address; request tokens are sequential, so
--      they are never used in it). The server emails the link, the email and the password once.
--   2. ots_sample_login(): the right email + password on a browser binds the access to that
--      browser (a secret only that browser holds, kept here as a SHA-256 hash). From then on the
--      same browser always gets in; any other browser or device is refused, however correct the
--      password. Nobody is ever locked out by failed attempts.
--   3. ots_sample_session(): every page view and every file link checks the browser again.
--   4. Access lasts 7 days from when the email goes out.
--   5. Admin: see an access, free it from its browser, or send a new password (which also frees it
--      and restarts the 7 days).
--   6. A sample whose link went out is Sent; admins no longer email bucket keys for these setups.
--
-- The functions run as their owner (security definer) and are the only way in: the table has RLS
-- on and no policies. pgcrypto lives in the "extensions" schema on Supabase.

create extension if not exists pgcrypto;

create table if not exists public.ots_sample_access (
  request_id    uuid primary key references public.ots_requests (id) on delete cascade,
  access_id     text not null unique,
  email         text not null,
  password_hash text not null,
  expires_at    timestamptz not null,
  device_hash   text,
  bound_at      timestamptz,
  last_seen_at  timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
alter table public.ots_sample_access enable row level security;
revoke all on public.ots_sample_access from anon, authenticated;

-- Head + wrist and UMI (catalog.ts `sample: "portal"`; the two must agree).
create or replace function public.ots_sample_by_bucket(p_setup text)
returns boolean
language sql
immutable
as $$ select p_setup in ('head_wrist', 'umi') $$;

-- 16 characters from an alphabet without look-alikes (no 0/O, 1/l/I): about 90 bits.
create or replace function public.ots_sample_password()
returns text
language plpgsql
volatile
set search_path = public, extensions
as $$
declare
  a text := 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  b bytea := gen_random_bytes(16);
  s text := '';
begin
  for i in 0..15 loop
    s := s || substr(a, (get_byte(b, i) % length(a)) + 1, 1);
  end loop;
  return s;
end;
$$;

-- Called by the server right after the request is saved. Works once per request, only within 15
-- minutes of it, and only with the request's own email, so nobody can take over someone's access.
create or replace function public.ots_sample_issue(p_token text, p_email text)
returns table (access_id text, password text, expires_at timestamptz)
language plpgsql
security definer
set search_path = public, extensions
as $$
#variable_conflict use_column
declare
  r     public.ots_requests;
  v_pw  text := public.ots_sample_password();
  v_id  text := encode(gen_random_bytes(16), 'hex');
  v_exp timestamptz := now() + interval '7 days';
begin
  select * into r from public.ots_requests q where q.token = p_token for update;
  if not found or r.kind <> 'sample' or not public.ots_sample_by_bucket(r.capture_setup)
     or lower(trim(p_email)) <> r.email or r.created_at < now() - interval '15 minutes' then
    raise exception 'No new sample request %.', p_token using errcode = 'P0002';
  end if;
  if exists (select 1 from public.ots_sample_access a where a.request_id = r.id) then
    raise exception 'Sample % already has its access.', p_token using errcode = '23505';
  end if;
  insert into public.ots_sample_access (request_id, access_id, email, password_hash, expires_at)
  values (r.id, v_id, r.email, crypt(v_pw, gen_salt('bf', 10)), v_exp);
  return query select v_id, v_pw, v_exp;
end;
$$;

-- 'ok' (signed in on this browser), 'invalid' (wrong link, email or password), 'expired',
-- or 'other_device' (right password, but the access is in use on another browser).
create or replace function public.ots_sample_login(p_access text, p_email text, p_password text, p_device text)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  a    public.ots_sample_access;
  v_dh text;
begin
  if coalesce(length(p_device), 0) < 32 then
    return 'invalid';
  end if;
  select * into a from public.ots_sample_access s where s.access_id = p_access for update;
  if not found or a.email <> lower(trim(p_email)) or a.password_hash <> crypt(coalesce(p_password, ''), a.password_hash) then
    return 'invalid';
  end if;
  if a.expires_at < now() then
    return 'expired';
  end if;
  v_dh := encode(digest(p_device, 'sha256'), 'hex');
  if a.device_hash is null then
    update public.ots_sample_access set device_hash = v_dh, bound_at = now(), last_seen_at = now(), updated_at = now()
     where request_id = a.request_id;
    return 'ok';
  elsif a.device_hash = v_dh then
    update public.ots_sample_access set last_seen_at = now(), updated_at = now() where request_id = a.request_id;
    return 'ok';
  end if;
  return 'other_device';
end;
$$;

-- The signed-in browser's access, or no row: wrong browser, expired, or never signed in.
create or replace function public.ots_sample_session(p_access text, p_device text)
returns table (setup text, email text, expires_at timestamptz)
language plpgsql
security definer
set search_path = public, extensions
as $$
#variable_conflict use_column
begin
  if coalesce(length(p_device), 0) < 32 then
    return;
  end if;
  return query
    update public.ots_sample_access s set last_seen_at = now()
      from public.ots_requests r
     where s.access_id = p_access
       and s.device_hash = encode(digest(p_device, 'sha256'), 'hex')
       and s.expires_at > now()
       and r.id = s.request_id
    returning r.capture_setup, s.email, s.expires_at;
end;
$$;

-- ---------------------------------------------------------------- admin

create or replace function public.ots_sample_access_info(p_token text)
returns table (access_id text, expires_at timestamptz, bound_at timestamptz, last_seen_at timestamptz, created_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  if not public.is_ots_admin() then
    raise exception 'Only OTS admins can see sample access.' using errcode = '42501';
  end if;
  return query
    select s.access_id, s.expires_at, s.bound_at, s.last_seen_at, s.created_at
      from public.ots_sample_access s join public.ots_requests r on r.id = s.request_id
     where r.token = p_token;
end;
$$;

-- Frees the access from its browser: the next browser to sign in with the password gets it.
create or replace function public.ots_sample_reset_device(p_token text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req  uuid;
  v_mail text;
begin
  if not public.is_ots_admin() then
    raise exception 'Only OTS admins can reset a sample''s device.' using errcode = '42501';
  end if;
  update public.ots_sample_access s set device_hash = null, bound_at = null, updated_at = now()
    from public.ots_requests r
   where r.token = p_token and r.id = s.request_id
  returning r.id into v_req;
  if v_req is null then
    raise exception 'Sample % has no access yet.', p_token using errcode = 'P0002';
  end if;
  select email into v_mail from auth.users where id = auth.uid();
  insert into public.ots_request_events (request_id, from_status, to_status, note, actor, actor_email)
  select v_req, status, status, 'Sample access freed from its browser', auth.uid(), v_mail from public.ots_requests where id = v_req;
end;
$$;

-- A new password (and a new access for a sample from before this file): frees the browser and
-- restarts the 7 days. The old password stops working. Returns the new one, once, for the email.
create or replace function public.ots_sample_reissue(p_token text)
returns table (access_id text, password text, expires_at timestamptz)
language plpgsql
security definer
set search_path = public, extensions
as $$
#variable_conflict use_column
declare
  r     public.ots_requests;
  v_pw  text := public.ots_sample_password();
  v_id  text;
  v_exp timestamptz := now() + interval '7 days';
begin
  if not public.is_ots_admin() then
    raise exception 'Only OTS admins can send a new sample password.' using errcode = '42501';
  end if;
  select * into r from public.ots_requests q where q.token = p_token for update;
  if not found or r.kind <> 'sample' or not public.ots_sample_by_bucket(r.capture_setup) then
    raise exception 'No head + wrist or UMI sample %.', p_token using errcode = 'P0002';
  end if;
  insert into public.ots_sample_access as s (request_id, access_id, email, password_hash, expires_at)
  values (r.id, encode(gen_random_bytes(16), 'hex'), r.email, crypt(v_pw, gen_salt('bf', 10)), v_exp)
  on conflict (request_id) do update
     set password_hash = excluded.password_hash, expires_at = excluded.expires_at, email = excluded.email,
         device_hash = null, bound_at = null, updated_at = now()
  returning s.access_id into v_id;
  return query select v_id, v_pw, v_exp;
end;
$$;

-- ---------------------------------------------------------------- status

-- The automatic email (as in 017), now for every sample: the Drive link (Ego-centric) or the
-- sign-in link (head + wrist, UMI) went out, so the request becomes Sent.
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

  v_sent := r.kind = 'sample' and r.status = 'submitted';

  update public.ots_requests
     set customer_emailed_at  = now(),
         customer_email_id    = left(p_email_id, 200),
         customer_email_error = null,
         status               = case when v_sent then 'sample_sent' else r.status end,
         updated_at           = now()
   where id = r.id;

  if v_sent then
    insert into public.ots_request_events (request_id, from_status, to_status, note, actor, actor_email)
    values (r.id, r.status, 'sample_sent',
            case when public.ots_sample_by_bucket(r.capture_setup) then 'Sample sign-in link emailed' else 'Google Drive link emailed' end,
            auth.uid(), (select email from auth.users where id = auth.uid()));
  end if;
end;
$$;

revoke all on function public.ots_sample_password() from public, anon, authenticated;
revoke all on function public.ots_sample_issue(text, text) from public;
revoke all on function public.ots_sample_login(text, text, text, text) from public;
revoke all on function public.ots_sample_session(text, text) from public;
revoke all on function public.ots_sample_access_info(text) from public, anon;
revoke all on function public.ots_sample_reset_device(text) from public, anon;
revoke all on function public.ots_sample_reissue(text) from public, anon;
grant execute on function public.ots_sample_issue(text, text) to anon, authenticated;
grant execute on function public.ots_sample_login(text, text, text, text) to anon, authenticated;
grant execute on function public.ots_sample_session(text, text) to anon, authenticated;
grant execute on function public.ots_sample_access_info(text) to authenticated;
grant execute on function public.ots_sample_reset_device(text) to authenticated;
grant execute on function public.ots_sample_reissue(text) to authenticated;

notify pgrst, 'reload schema';
