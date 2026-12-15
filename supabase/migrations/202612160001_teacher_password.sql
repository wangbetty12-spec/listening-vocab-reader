-- Password-only single-teacher login no longer requires a Supabase Auth user.
-- Keep a configured legacy TEACHER_USER_ID to retain ownership of existing tasks.
alter table public.assessment_assignments
  drop constraint if exists assessment_assignments_teacher_id_fkey;

-- Store only a server-HMAC digest of the source IP, never a password or raw IP.
create table if not exists public.assessment_teacher_login_limits (
  key_hash text primary key check (key_hash ~ '^[a-f0-9]{64}$'),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  window_started_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.assessment_teacher_login_limits enable row level security;

create or replace function public.assessment_teacher_login_guard(
  p_key text,
  p_reset boolean default false
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_limit public.assessment_teacher_login_limits%rowtype;
  v_now timestamptz := now();
  v_retry integer;
begin
  if p_key is null or p_key !~ '^[a-f0-9]{64}$' then raise exception 'invalid_rate_key'; end if;
  if p_reset then
    delete from public.assessment_teacher_login_limits where key_hash = p_key;
    return jsonb_build_object('allowed', true, 'retry_after', 0);
  end if;

  insert into public.assessment_teacher_login_limits (key_hash, window_started_at, updated_at)
    values (p_key, v_now, v_now) on conflict (key_hash) do nothing;
  select * into v_limit from public.assessment_teacher_login_limits where key_hash = p_key for update;
  if v_limit.window_started_at <= v_now - interval '15 minutes' then
    v_limit.attempt_count := 0;
    v_limit.window_started_at := v_now;
  end if;
  if v_limit.attempt_count >= 10 then
    v_retry := greatest(1, ceil(extract(epoch from (v_limit.window_started_at + interval '15 minutes' - v_now)))::integer);
    return jsonb_build_object('allowed', false, 'retry_after', v_retry);
  end if;

  update public.assessment_teacher_login_limits
    set attempt_count = v_limit.attempt_count + 1,
        window_started_at = v_limit.window_started_at,
        updated_at = v_now
    where key_hash = p_key;
  -- Do not retain inactive login buckets indefinitely.
  delete from public.assessment_teacher_login_limits where updated_at < v_now - interval '1 day';
  return jsonb_build_object('allowed', true, 'retry_after', 0);
end;
$$;

revoke all on public.assessment_teacher_login_limits from public, anon, authenticated;
grant all on public.assessment_teacher_login_limits to service_role;
revoke all on function public.assessment_teacher_login_guard(text, boolean) from public, anon, authenticated;
grant execute on function public.assessment_teacher_login_guard(text, boolean) to service_role;
