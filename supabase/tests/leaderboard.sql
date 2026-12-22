-- Run on an empty Postgres 16 or 17: psql -v ON_ERROR_STOP=1 -f supabase/tests/leaderboard.sql (from the repo root).
-- Makes the roles a Supabase project already has, with Supabase's open default grants, applies the migration, checks it.
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
\i supabase/migrations/20261222170000_leaderboard.sql

create function pg_temp.player(n int) returns text language sql as $$ select encode(sha256(n::text::bytea), 'hex') $$;
create function pg_temp.post(d date, n int, pct int, loss numeric, conn text default null, lim int default 20) returns text language sql as
  $$ select public.post_daily_score(d, pg_temp.player(n), 'P' || n || 'x', pct, loss, false, '{}', conn, lim) $$;

-- The public roles can do nothing, whichever door they try.
do $$
declare r text; q text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    foreach q in array array[
      'select * from public.daily_scores', 'delete from public.daily_scores', 'update public.daily_scores set percentile = 100',
      'insert into public.daily_scores (daily_date, player, name, percentile, loss_pts, scored, run) values (''2026-12-22'', repeat(''a'', 64), ''Me'', 100, 0, true, ''{}'')',
      'select public.daily_board(''2026-12-22'', null, 5)', 'select public.remove_player(repeat(''a'', 64))',
      'select public.post_daily_score(''2026-12-22'', repeat(''a'', 64), ''Me'', 100, 0, true, ''{}'', null, 5)'] loop
      begin
        execute format('set local role %I', r); execute q;
        raise exception 'OPEN: % could run %', r, q;
      exception when insufficient_privilege then null;
      end;
      reset role;
    end loop;
    foreach q in array array['daily_board(date,text,int)', 'remove_player(text)', 'post_daily_score(date,text,text,int,numeric,boolean,jsonb,text,int)'] loop
      assert not has_function_privilege(r, 'public.' || q, 'execute'), r || ' may call ' || q;
    end loop;
    assert not has_table_privilege(r, 'public.daily_scores', 'select, insert, update, delete, truncate'), r || ' has a table grant';
  end loop;
  -- And if someone grants the table back by mistake, RLS still shows no rows and takes none.
  assert (select relrowsecurity from pg_class where oid = 'public.daily_scores'::regclass), 'RLS is off';
  assert (select count(*) = 0 from pg_policies where tablename = 'daily_scores'), 'a policy appeared';
end $$;

set role service_role;
do $$
declare b jsonb; d date := '2026-12-22';
begin
  assert public.daily_board(d, null, 5) = '{"players": 0, "rows": [], "you": null}', 'an empty day';
  assert pg_temp.post(d, 1, 80, 5.0) = 'posted';
  assert pg_temp.post(d, 1, 99, 0.0) = 'again', 'one post a day';
  assert pg_temp.post(d, 2, 90, 9.0) = 'posted';
  assert pg_temp.post(d, 3, 90, 2.0) = 'posted';
  assert pg_temp.post(d, 4, 90, 2.0) = 'posted';
  assert pg_temp.post(d, 5, 10, 60.0) = 'posted';
  assert pg_temp.post(d - 1, 1, 50, 1.0) = 'posted', 'another day is another board';
  b := public.daily_board(d, pg_temp.player(5), 4);
  assert (b->>'players')::int = 5;
  assert jsonb_path_query_array(b, '$.rows[*].name') = '["P3x", "P4x", "P2x", "P1x"]', 'percentile, then chance given up, then who came first: ' || b;
  assert jsonb_path_query_array(b, '$.rows[*].rank') = '[1, 1, 3, 4]', 'equal scores share a rank';
  assert b->'you'->>'rank' = '5' and (b->'you'->>'you')::boolean, 'your own row, though it is below the fold';
  assert b::text !~ '[0-9a-f]{64}', 'a player id left the database';
  update public.daily_scores set hidden = true where player = pg_temp.player(3);
  b := public.daily_board(d, null, 4);
  assert (b->>'players')::int = 4 and b->'rows'->0->>'name' = 'P4x' and b->'you' = 'null', 'hidden rows are off the board';
  assert public.remove_player(pg_temp.player(1)) = 2 and public.remove_player(pg_temp.player(1)) = 0, 'gone from every day';
  -- Flood limit: per connection, per day.
  assert pg_temp.post(d, 11, 50, 1, 'c1', 2) = 'posted' and pg_temp.post(d, 12, 50, 1, 'c1', 2) = 'posted';
  assert pg_temp.post(d, 13, 50, 1, 'c1', 2) = 'flood' and pg_temp.post(d, 13, 50, 1, 'c2', 2) = 'posted';
  assert pg_temp.post(d, 11, 50, 1, 'c1', 2) = 'again', 'someone already on the board is told so, not that he is flooding';
  assert pg_temp.post(d + 2, 14, 50, 1, 'c3', 2) = 'posted';
  assert (select count(*) = 0 from public.daily_scores where daily_date = d and conn is not null), 'connection hashes outlive the day';
end $$;
-- The table refuses what the server should never send.
do $$
declare bad text;
begin
  foreach bad in array array[
    $q$select public.post_daily_score('2026-12-22', 'token', 'Me', 5, 0, true, '{}', null, 5)$q$,
    $q$select public.post_daily_score('2026-12-22', repeat('b', 64), 'M', 5, 0, true, '{}', null, 5)$q$,
    $q$select public.post_daily_score('2026-12-22', repeat('b', 64), repeat('M', 17), 5, 0, true, '{}', null, 5)$q$,
    $q$select public.post_daily_score('2026-12-22', repeat('b', 64), 'Me', 101, 0, true, '{}', null, 5)$q$,
    $q$select public.post_daily_score('2026-12-22', repeat('b', 64), 'Me', 5, -1, true, '{}', null, 5)$q$] loop
    begin execute bad; raise exception 'TOOK: %', bad; exception when check_violation then null; end;
  end loop;
end $$;
\echo leaderboard.sql: all checks passed
