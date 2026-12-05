-- Read-only lead feed for Awign Forms (the awign-forms project): it copies every kiosk request
-- into Awign's shared lead dashboard every 10 minutes, so the team can track and reply to it
-- next to the website and marketplace leads.
-- Run after 018_sample_portal.sql. Safe to re-run. No existing row is changed.
--
-- Access model
--   * awign-forms calls ots_lead_feed() with the anon key plus a feed key: a long random string
--     kept only in awign-forms' .env.local. This database stores its SHA-256, in ots_feed_keys,
--     a table no API role can read. The service-role key is not needed and must not be handed out.
--   * The feed returns contact and request fields only: never bucket names, access key ids, S3
--     details, email ids or errors, the breakdown, sample passwords, or the episode index.
--   * Rows come in order of their last change, (updated_at, id), so a request is sent again when
--     its status moves (in review, access sent, sample sent) and the dashboard keeps up.
--
-- Add the key. awign-forms prints this line with the hash filled in (README there, "OTS kiosk
-- requests"); the plain key never goes into SQL:
--   insert into public.ots_feed_keys (key_hash, label) values ('<sha256 hex>', 'awign-forms');
-- Revoke it (the next poll fails with "invalid feed key"):
--   delete from public.ots_feed_keys where label = 'awign-forms';
-- Undo this file:
--   drop function if exists public.ots_lead_feed(text, timestamptz, uuid, integer);
--   drop table if exists public.ots_feed_keys;

create table if not exists public.ots_feed_keys (
  key_hash     text primary key check (key_hash ~ '^[0-9a-f]{64}$'),
  label        text not null,
  created_at   timestamptz not null default now(),
  last_used_at timestamptz
);

alter table public.ots_feed_keys enable row level security;
revoke all on public.ots_feed_keys from anon, authenticated;

create index if not exists ots_requests_updated_at_id_idx on public.ots_requests (updated_at, id);

create or replace function public.ots_lead_feed(
  p_key      text,
  p_after    timestamptz default null,
  p_after_id uuid default null,
  p_limit    integer default 200
)
returns table (
  id                  uuid,
  token               text,
  kind                text,
  status              text,
  capture_setup       text,
  environments        text[],
  skills              text[],
  difficulties        text[],
  matching_hours      integer,
  requested_hours     integer,
  matching_bytes      bigint,
  delivery_format     text,
  full_name           text,
  email               text,
  phone               text,
  company             text,
  source              text,
  is_demo             boolean,
  for_training        boolean,
  for_own_lab         boolean,
  review_note         text,
  reviewed_at         timestamptz,
  customer_emailed_at timestamptz,
  access_sent_at      timestamptz,
  created_at          timestamptz,
  updated_at          timestamptz
)
language plpgsql
security definer
set search_path = public, extensions
as $$
#variable_conflict use_column
declare
  v_hash text := encode(digest(coalesce(p_key, ''), 'sha256'), 'hex');
begin
  if coalesce(length(p_key), 0) < 32
     or not exists (select 1 from public.ots_feed_keys k where k.key_hash = v_hash) then
    raise exception 'invalid feed key' using errcode = '28000';
  end if;

  update public.ots_feed_keys k set last_used_at = now() where k.key_hash = v_hash;

  return query
    select r.id, r.token, r.kind, r.status, r.capture_setup,
           r.environments, r.skills, r.difficulties,
           r.matching_hours, r.requested_hours, r.matching_bytes, r.delivery_format,
           r.full_name, r.email, r.phone, r.company, r.source, r.is_demo,
           r.for_training, r.for_own_lab, r.review_note,
           r.reviewed_at, r.customer_emailed_at, r.access_sent_at,
           r.created_at, r.updated_at
      from public.ots_requests r
     where p_after is null
        or r.updated_at > p_after
        or (r.updated_at = p_after and r.id > coalesce(p_after_id, '00000000-0000-0000-0000-000000000000'::uuid))
     order by r.updated_at, r.id
     limit least(greatest(coalesce(p_limit, 200), 1), 500);
end;
$$;

revoke all on function public.ots_lead_feed(text, timestamptz, uuid, integer) from public;
grant execute on function public.ots_lead_feed(text, timestamptz, uuid, integer) to anon, authenticated;
