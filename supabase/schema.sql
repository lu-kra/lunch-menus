create table public.lunch_polls (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references auth.users (id),
  title text not null check (char_length(title) between 1 and 120),
  lunch_date date not null,
  options jsonb not null check (
    case when jsonb_typeof(options) = 'array'
      then jsonb_array_length(options) between 2 and 100
      else false
    end
  ),
  created_at timestamptz not null default now()
);

create table public.lunch_poll_votes (
  poll_id uuid not null references public.lunch_polls (id) on delete cascade,
  voter_id uuid not null,
  option_id text not null,
  updated_at timestamptz not null default now(),
  primary key (poll_id, voter_id)
);

create table public.lunch_poll_admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);

alter table public.lunch_polls enable row level security;
alter table public.lunch_poll_votes enable row level security;
alter table public.lunch_poll_admins enable row level security;

grant select (id, title, lunch_date, options, created_at) on public.lunch_polls to anon, authenticated;
grant insert (created_by, title, lunch_date, options) on public.lunch_polls to authenticated;
grant usage on schema public to anon, authenticated;

create or replace function public.is_lunch_poll_admin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.lunch_poll_admins where user_id = (select auth.uid())
  );
$$;

create policy "Anyone can read lunch polls"
  on public.lunch_polls for select to anon, authenticated
  using (true);

create policy "Poll admins can create lunch polls"
  on public.lunch_polls for insert to authenticated
  with check (created_by = (select auth.uid()) and public.is_lunch_poll_admin());

create or replace function public.get_lunch_poll_results(
  poll_id_input uuid,
  voter_id_input uuid
)
returns table (option_id text, vote_count bigint, voted_by_me boolean)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    poll_option.value ->> 'id',
    count(vote.voter_id),
    coalesce(bool_or(vote.voter_id = voter_id_input), false)
  from public.lunch_polls as poll
  cross join lateral jsonb_array_elements(poll.options) as poll_option(value)
  left join public.lunch_poll_votes as vote
    on vote.poll_id = poll.id
    and vote.option_id = poll_option.value ->> 'id'
  where poll.id = poll_id_input
  group by poll_option.value ->> 'id';
$$;

create or replace function public.cast_lunch_poll_vote(
  poll_id_input uuid,
  option_id_input text,
  voter_id_input uuid
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not exists (
    select 1
    from public.lunch_polls as poll
    cross join lateral jsonb_array_elements(poll.options) as poll_option(value)
    where poll.id = poll_id_input
      and poll_option.value ->> 'id' = option_id_input
  ) then
    raise exception 'Invalid poll option';
  end if;

  insert into public.lunch_poll_votes (poll_id, voter_id, option_id)
  values (poll_id_input, voter_id_input, option_id_input)
  on conflict (poll_id, voter_id) do update
    set option_id = excluded.option_id, updated_at = now();
end;
$$;

revoke all on public.lunch_poll_votes from anon, authenticated;
revoke all on public.lunch_poll_admins from anon, authenticated;
revoke all on function public.is_lunch_poll_admin() from public;
revoke all on function public.get_lunch_poll_results(uuid, uuid) from public;
revoke all on function public.cast_lunch_poll_vote(uuid, text, uuid) from public;
grant execute on function public.is_lunch_poll_admin() to authenticated;
grant execute on function public.get_lunch_poll_results(uuid, uuid) to anon, authenticated;
grant execute on function public.cast_lunch_poll_vote(uuid, text, uuid) to anon, authenticated;
