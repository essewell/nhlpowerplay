# Leaderboard database

One table and three functions, in `migrations/`. The site's server is the only thing that talks to it. The browser never
does, so there is no anonymous sign-in, no auth setting, no policy and no public key to configure.

## Set up the hosted project
From the repo root, on a machine signed in to the Supabase account that owns the project **PowerPlay**. Any other project
on the account (a work one, for example) must not be touched: if PowerPlay is not in the list, stop.

0. `npx supabase --version`. On 3.x add `--remote` to every `db` and `migration` command below: without it they mean a local
   database, and succeed without touching the project. On 2.x they already mean the linked project.
1. `npx supabase login`, then `npx supabase projects list`. Copy the reference id of the project named PowerPlay.
2. `npx supabase link --project-ref <that id>`. If it asks for the database password, the owner types it in the terminal.
3. `npx supabase db push --dry-run` must list exactly one migration, `20261222170000_leaderboard.sql`.
4. `npx supabase db push`, then `npx supabase migration list`: local and remote show the same one.
5. Leave every project setting as it comes. The Data API has to stay on (it is by default) with the `public` schema exposed.

## Check it
In the SQL editor (a read-only connection, like the CLI's read-only query mode, may not run `daily_board`):
- `select public.daily_board('2026-12-22', null, 5);` gives `{"you": null, "rows": [], "players": 0}`.
- `select has_table_privilege('anon', 'public.daily_scores', 'select'), has_function_privilege('anon', 'public.daily_board(date,text,int)', 'execute'), relrowsecurity from pg_class where oid = 'public.daily_scores'::regclass;`
  gives `false, false, true`.

## Tell Netlify
Site `powerplay-game`, context **production** only, scope Functions where the plan has scopes. Previews and branch
deploys use a practice board even if they can see these settings (`pickStore`), but the key has no business there.

| Name | What | Secret |
|---|---|---|
| `SUPABASE_URL` | The project's API URL | no |
| `SUPABASE_SECRET_KEY` | A secret key of the project (`sb_secret_...`, Settings > API keys) | **yes** |

The key goes straight from Supabase into Netlify: never into the repo, a chat or a log. It works from the next production deploy
on. After that deploy, `/api/leaderboard?date=<today>` answers with a board and `"practice": false`.

## Looking after it
- **Rude name:** in the table editor set `hidden` to true on the row.
- **Tests:** `tests/leaderboard.sql` runs the migration on an empty Postgres and checks who may do what. CI runs it on every push.
