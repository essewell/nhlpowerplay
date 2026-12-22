-- The Daily leaderboard. One row per player per Daily.
--
-- Only the site's own server touches this, with the project's secret key (role service_role). Nothing here is open to
-- the public keys: RLS is on with no policy, which refuses anon and authenticated outright, and their grants are gone too.
-- Apply with `supabase db push`, or paste it into the SQL editor. Forward-only, runs once.

create table public.daily_scores (
  daily_date  date        not null,
  -- sha256 of a random token that lives on the player's device. No account, no email.
  player      text        not null check (player ~ '^[0-9a-f]{64}$'),
  name        text        not null check (char_length(name) between 2 and 16),
  -- The server's own score for the run below. Never a number the browser sent.
  percentile  smallint    not null check (percentile between 0 and 100),
  loss_pts    numeric(7,1) not null check (loss_pts >= 0),
  scored      boolean     not null,
  -- The replay key (seed, formation, calls): any score can be worked out again from it.
  run         jsonb       not null,
  -- Keyed hash of the connection and the date, to stop one connection flooding a day. Cleared once the day is over.
  conn        text,
  -- Set to true in the dashboard to take a rude name off the board.
  hidden      boolean     not null default false,
  created_at  timestamptz not null default now(),
  primary key (daily_date, player)
);
create index daily_scores_board on public.daily_scores (daily_date, percentile desc, loss_pts) where not hidden;
create index daily_scores_player on public.daily_scores (player);
create index daily_scores_conn on public.daily_scores (daily_date, conn) where conn is not null;

alter table public.daily_scores enable row level security;
revoke all on public.daily_scores from public, anon, authenticated;
grant select, insert, update, delete on public.daily_scores to service_role;

-- 'posted', 'again' (this player is already on that day's board; nothing changes) or 'flood' (too many from one connection).
create function public.post_daily_score(
  p_date date, p_player text, p_name text, p_percentile int, p_loss numeric, p_scored boolean, p_run jsonb,
  p_conn text, p_conn_limit int
) returns text language plpgsql security invoker set search_path = '' as $$
begin
  if exists (select 1 from public.daily_scores where daily_date = p_date and player = p_player) then
    return 'again';
  end if;
  if p_conn is not null then
    -- One at a time per connection, so two posts at once cannot both slip under the limit.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_conn, 0));
    if (select count(*) from public.daily_scores where daily_date = p_date and conn = p_conn) >= p_conn_limit then
      return 'flood';
    end if;
  end if;
  update public.daily_scores set conn = null where conn is not null and daily_date < p_date - 1;
  insert into public.daily_scores (daily_date, player, name, percentile, loss_pts, scored, run, conn)
    values (p_date, p_player, p_name, p_percentile, p_loss, p_scored, p_run, p_conn)
    on conflict (daily_date, player) do nothing;
  return case when found then 'posted' else 'again' end;
end $$;

-- The top of one day's board, and the asking player's own row wherever it is. Equal scores share a rank.
create function public.daily_board(p_date date, p_player text, p_top int) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with ranked as (
    select player, name, percentile, loss_pts, scored, created_at,
           rank() over (order by percentile desc, loss_pts) as rank
      from public.daily_scores where daily_date = p_date and not hidden
  ), rows as (
    select rank, created_at, player = coalesce(p_player, '') as you,
           pg_catalog.jsonb_build_object('rank', rank, 'name', name, 'percentile', percentile, 'lossPts', loss_pts,
                                         'scored', scored, 'you', player = coalesce(p_player, '')) as row
      from ranked
  )
  select pg_catalog.jsonb_build_object(
    'players', (select count(*) from rows),
    'rows', coalesce((select pg_catalog.jsonb_agg(row order by rank, created_at)
                        from (select * from rows order by rank, created_at limit p_top) top), '[]'::jsonb),
    'you', (select row from rows where you limit 1));
$$;

-- Everything a player ever posted. Returns how many rows went.
create function public.remove_player(p_player text) returns int
language plpgsql security invoker set search_path = '' as $$
declare n int;
begin
  delete from public.daily_scores where player = p_player;
  get diagnostics n = row_count;
  return n;
end $$;

revoke execute on function public.post_daily_score(date, text, text, int, numeric, boolean, jsonb, text, int) from public, anon, authenticated;
revoke execute on function public.daily_board(date, text, int) from public, anon, authenticated;
revoke execute on function public.remove_player(text) from public, anon, authenticated;
grant execute on function public.post_daily_score(date, text, text, int, numeric, boolean, jsonb, text, int) to service_role;
grant execute on function public.daily_board(date, text, int) to service_role;
grant execute on function public.remove_player(text) to service_role;
