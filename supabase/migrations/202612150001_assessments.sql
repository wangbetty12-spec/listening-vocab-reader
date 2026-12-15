create table if not exists public.assessment_assignments (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references auth.users(id) on delete restrict,
  title text not null check (char_length(title) between 1 and 120),
  status text not null default 'draft' check (status in ('draft', 'published', 'closed', 'archived')),
  token_hash text unique,
  settings jsonb not null default '{}'::jsonb,
  question_count integer not null default 0 check (question_count between 0 and 100),
  created_at timestamptz not null default now(),
  published_at timestamptz,
  closed_at timestamptz
);

create table if not exists public.assessment_questions (
  assignment_id uuid not null references public.assessment_assignments(id) on delete cascade,
  id text not null,
  position integer not null check (position > 0),
  word_id text not null,
  unit_number integer not null,
  question_type text not null check (question_type in ('audio_meaning', 'audio_word', 'meaning_word', 'word_meaning')),
  word text not null,
  phonetic text not null default '',
  meaning_zh text not null,
  prompt_kind text not null check (prompt_kind in ('audio', 'text')),
  prompt_text text not null default '',
  audio_url text not null default '',
  options jsonb not null check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) = 4),
  correct_option_id text not null,
  created_at timestamptz not null default now(),
  primary key (assignment_id, id),
  unique (assignment_id, position)
);

create table if not exists public.assessment_attempts (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assessment_assignments(id) on delete restrict,
  student_name text not null check (char_length(student_name) between 1 and 80),
  identity_status text not null default 'unverified' check (identity_status in ('unverified', 'verified')),
  status text not null default 'in_progress' check (status in ('in_progress', 'submitted', 'interrupted', 'voided')),
  session_hash text not null unique,
  session_expires_at timestamptz not null,
  question_order text[] not null,
  option_order jsonb not null default '{}'::jsonb,
  current_position integer not null default 0,
  current_play_count integer not null default 0,
  current_presented_at timestamptz,
  current_audio_ended_at timestamptz,
  current_deadline_at timestamptz,
  correct_count integer not null default 0,
  total_count integer not null check (total_count > 0),
  score numeric(6, 2) not null default 0,
  duration_ms bigint,
  started_at timestamptz not null default now(),
  submitted_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.assessment_answers (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null,
  attempt_id uuid not null references public.assessment_attempts(id) on delete cascade,
  question_id text not null,
  selected_option_id text,
  result_status text not null check (result_status in ('correct', 'wrong', 'timeout', 'skipped')),
  is_correct boolean not null default false,
  response_ms integer not null default 0 check (response_ms >= 0),
  play_count integer not null default 0 check (play_count >= 0),
  idempotency_key text not null,
  submitted_at timestamptz not null default now(),
  foreign key (assignment_id, question_id)
    references public.assessment_questions(assignment_id, id) on delete restrict,
  unique (attempt_id, question_id),
  unique (attempt_id, idempotency_key)
);

create index if not exists assessment_assignments_owner_status_idx
  on public.assessment_assignments (teacher_id, status, created_at desc);
create index if not exists assessment_attempts_assignment_status_idx
  on public.assessment_attempts (assignment_id, status, submitted_at desc);
create index if not exists assessment_answers_attempt_idx
  on public.assessment_answers (attempt_id, question_id);

alter table public.assessment_assignments enable row level security;
alter table public.assessment_questions enable row level security;
alter table public.assessment_attempts enable row level security;
alter table public.assessment_answers enable row level security;

create or replace function public.assessment_mark_presented(
  p_attempt_id uuid,
  p_session_hash text,
  p_question_id text,
  p_start_timer boolean default false
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_attempt public.assessment_attempts%rowtype;
  v_limit integer;
begin
  select a.* into v_attempt from public.assessment_attempts a
   where a.id = p_attempt_id and a.session_hash = p_session_hash for update;
  if not found or v_attempt.session_expires_at < now() then raise exception 'attempt_not_found'; end if;
  select coalesce((s.settings->>'time_limit_sec')::integer, 15) into v_limit
    from public.assessment_assignments s where s.id = v_attempt.assignment_id;
  if v_attempt.status <> 'in_progress' then raise exception 'attempt_closed'; end if;
  if v_attempt.current_position >= v_attempt.total_count then raise exception 'attempt_complete'; end if;
  if v_attempt.question_order[v_attempt.current_position + 1] is distinct from p_question_id then raise exception 'question_order_conflict'; end if;

  update public.assessment_attempts
     set current_presented_at = coalesce(current_presented_at, now()),
         current_deadline_at = case
           when p_start_timer and v_limit > 0 then coalesce(current_deadline_at, now() + make_interval(secs => v_limit))
           else current_deadline_at
         end
   where id = p_attempt_id
   returning * into v_attempt;
  return jsonb_build_object('presented_at', v_attempt.current_presented_at, 'deadline_at', v_attempt.current_deadline_at);
end;
$$;

create or replace function public.assessment_record_play(
  p_attempt_id uuid,
  p_session_hash text,
  p_question_id text
) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_attempt public.assessment_attempts%rowtype;
  v_max_plays integer;
  v_play_count integer;
begin
  select a.* into v_attempt from public.assessment_attempts a
   where a.id = p_attempt_id and a.session_hash = p_session_hash for update;
  if not found or v_attempt.session_expires_at < now() then raise exception 'attempt_not_found'; end if;
  select coalesce((s.settings->>'max_plays')::integer, 2) into v_max_plays
    from public.assessment_assignments s where s.id = v_attempt.assignment_id;
  if v_attempt.status <> 'in_progress' then raise exception 'attempt_closed'; end if;
  if v_attempt.current_position >= v_attempt.total_count then raise exception 'attempt_complete'; end if;
  if v_attempt.question_order[v_attempt.current_position + 1] is distinct from p_question_id then raise exception 'question_order_conflict'; end if;
  if v_max_plays > 0 and v_attempt.current_play_count >= v_max_plays then raise exception 'play_limit_reached'; end if;
  update public.assessment_attempts set current_play_count = current_play_count + 1 where id = p_attempt_id returning current_play_count into v_play_count;
  return v_play_count;
end;
$$;

create or replace function public.assessment_record_audio_end(
  p_attempt_id uuid,
  p_session_hash text,
  p_question_id text
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_attempt public.assessment_attempts%rowtype;
  v_limit integer;
begin
  select a.* into v_attempt from public.assessment_attempts a
   where a.id = p_attempt_id and a.session_hash = p_session_hash for update;
  if not found or v_attempt.session_expires_at < now() then raise exception 'attempt_not_found'; end if;
  select coalesce((s.settings->>'time_limit_sec')::integer, 15) into v_limit
    from public.assessment_assignments s where s.id = v_attempt.assignment_id;
  if v_attempt.status <> 'in_progress' then raise exception 'attempt_closed'; end if;
  if v_attempt.current_position >= v_attempt.total_count then raise exception 'attempt_complete'; end if;
  if v_attempt.question_order[v_attempt.current_position + 1] is distinct from p_question_id then raise exception 'question_order_conflict'; end if;
  if v_attempt.current_play_count < 1 then raise exception 'audio_not_started'; end if;
  update public.assessment_attempts
     set current_audio_ended_at = coalesce(current_audio_ended_at, now()),
         current_deadline_at = case
           when v_limit > 0 then coalesce(current_deadline_at, now() + make_interval(secs => v_limit))
           else current_deadline_at
         end
   where id = p_attempt_id
   returning * into v_attempt;
  return jsonb_build_object('audio_ended_at', v_attempt.current_audio_ended_at, 'deadline_at', v_attempt.current_deadline_at);
end;
$$;

create or replace function public.assessment_submit_answer(
  p_attempt_id uuid,
  p_session_hash text,
  p_question_id text,
  p_selected_option_id text,
  p_action text,
  p_idempotency_key text
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_attempt public.assessment_attempts%rowtype;
  v_question public.assessment_questions%rowtype;
  v_prior public.assessment_answers%rowtype;
  v_status text;
  v_correct boolean := false;
  v_selected text;
  v_response_ms integer;
  v_now timestamptz := now();
  v_next integer;
  v_finished boolean;
  v_total_correct integer;
begin
  select * into v_attempt from public.assessment_attempts
   where id = p_attempt_id and session_hash = p_session_hash for update;
  if not found or v_attempt.session_expires_at < v_now then raise exception 'attempt_not_found'; end if;
  select * into v_prior from public.assessment_answers
   where attempt_id = p_attempt_id and idempotency_key = p_idempotency_key;
  if found then
    return jsonb_build_object('duplicate', true, 'finished', v_attempt.status = 'submitted', 'next_position', v_attempt.current_position);
  end if;
  if v_attempt.status <> 'in_progress' then raise exception 'attempt_closed'; end if;
  if v_attempt.current_position >= v_attempt.total_count then raise exception 'attempt_complete'; end if;
  if v_attempt.question_order[v_attempt.current_position + 1] is distinct from p_question_id then raise exception 'question_order_conflict'; end if;

  select * into v_question from public.assessment_questions
   where assignment_id = v_attempt.assignment_id and id = p_question_id;
  if not found then raise exception 'question_not_found'; end if;

  v_selected := p_selected_option_id;
  if v_attempt.current_deadline_at is not null and v_now >= v_attempt.current_deadline_at then
    v_status := 'timeout';
    v_selected := null;
  elsif p_action = 'timeout' then
    raise exception 'timer_not_expired';
  elsif p_action = 'skip' then
    v_status := 'skipped';
    v_selected := null;
  elsif p_action = 'answer' then
    if v_question.prompt_kind = 'audio' and v_attempt.current_audio_ended_at is null then raise exception 'audio_not_ready'; end if;
    if not exists (
      select 1 from jsonb_array_elements(v_question.options) as option_item(value)
       where option_item.value->>'id' = p_selected_option_id
    ) then raise exception 'invalid_option'; end if;
    v_correct := p_selected_option_id = v_question.correct_option_id;
    v_status := case when v_correct then 'correct' else 'wrong' end;
  else
    raise exception 'invalid_action';
  end if;

  v_response_ms := greatest(0, (extract(epoch from (v_now - coalesce(v_attempt.current_audio_ended_at, v_attempt.current_presented_at, v_attempt.started_at))) * 1000)::integer);
  insert into public.assessment_answers (
    assignment_id, attempt_id, question_id, selected_option_id,
    result_status, is_correct, response_ms, play_count, idempotency_key, submitted_at
  ) values (
    v_attempt.assignment_id, p_attempt_id, p_question_id, v_selected,
    v_status, v_correct, v_response_ms, v_attempt.current_play_count, p_idempotency_key, v_now
  );

  v_next := v_attempt.current_position + 1;
  v_finished := v_next >= v_attempt.total_count;
  v_total_correct := v_attempt.correct_count + case when v_correct then 1 else 0 end;
  update public.assessment_attempts
     set current_position = v_next,
         current_play_count = 0,
         current_presented_at = null,
         current_audio_ended_at = null,
         current_deadline_at = null,
         correct_count = v_total_correct,
         score = case when v_finished then round(100.0 * v_total_correct / total_count, 2) else 0 end,
         status = case when v_finished then 'submitted' else 'in_progress' end,
         submitted_at = case when v_finished then v_now else null end,
         duration_ms = case when v_finished then greatest(0, (extract(epoch from (v_now - started_at)) * 1000)::bigint) else null end
   where id = p_attempt_id;

  return jsonb_build_object(
    'duplicate', false,
    'finished', v_finished,
    'next_position', v_next,
    'correct_count', v_total_correct,
    'total_count', v_attempt.total_count,
    'score', case when v_finished then round(100.0 * v_total_correct / v_attempt.total_count, 2) else null end
  );
end;
$$;

revoke all on function public.assessment_mark_presented(uuid, text, text, boolean) from public, anon, authenticated;
revoke all on function public.assessment_record_play(uuid, text, text) from public, anon, authenticated;
revoke all on function public.assessment_record_audio_end(uuid, text, text) from public, anon, authenticated;
revoke all on function public.assessment_submit_answer(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.assessment_mark_presented(uuid, text, text, boolean) to service_role;
grant execute on function public.assessment_record_play(uuid, text, text) to service_role;
grant execute on function public.assessment_record_audio_end(uuid, text, text) to service_role;
grant execute on function public.assessment_submit_answer(uuid, text, text, text, text, text) to service_role;

revoke all on public.assessment_assignments, public.assessment_questions,
  public.assessment_attempts, public.assessment_answers from anon, authenticated;
grant all on public.assessment_assignments, public.assessment_questions,
  public.assessment_attempts, public.assessment_answers to service_role;
