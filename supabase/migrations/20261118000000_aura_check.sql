-- Aura Check database.
-- The website talks to the database only through the aura_* functions below.
-- Tables have row level security switched on with no policies, so nobody can
-- read or write them directly with the public key.

create table if not exists public.aura_groups (
  code text primary key,
  name text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.aura_members (
  id bigint generated always as identity primary key,
  group_code text not null references public.aura_groups (code) on delete cascade,
  name text not null,
  token text not null unique,
  created_at timestamptz not null default now()
);
create unique index if not exists aura_members_group_name on public.aura_members (group_code, lower(name));

create table if not exists public.aura_ratings (
  rater_id bigint not null references public.aura_members (id) on delete cascade,
  target_id bigint not null references public.aura_members (id) on delete cascade,
  rizz smallint not null check (rizz between 1 and 10),
  drip smallint not null check (drip between 1 and 10),
  humor smallint not null check (humor between 1 and 10),
  loyalty smallint not null check (loyalty between 1 and 10),
  brains smallint not null check (brains between 1 and 10),
  vibes smallint not null check (vibes between 1 and 10),
  updated_at timestamptz not null default now(),
  primary key (rater_id, target_id),
  check (rater_id <> target_id)
);
create index if not exists aura_ratings_target on public.aura_ratings (target_id);

-- One row per browser that has opened the site.
create table if not exists public.aura_visitors (
  visitor_id text primary key,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  visits integer not null default 1
);

-- One row each time somebody taps a share button.
create table if not exists public.aura_shares (
  id bigint generated always as identity primary key,
  member_id bigint references public.aura_members (id) on delete cascade,
  visitor_id text,
  group_code text,
  kind text not null,
  created_at timestamptz not null default now()
);
create index if not exists aura_shares_member on public.aura_shares (member_id);

-- SHA-256 hashes of the admin passcodes for the /admin page.
create table if not exists public.aura_admin_keys (
  key_hash text primary key,
  created_at timestamptz not null default now()
);

-- Wrong-passcode attempts on the admin page, used to throttle guessing.
create table if not exists public.aura_admin_attempts (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now()
);
create index if not exists aura_admin_attempts_time on public.aura_admin_attempts (created_at);

alter table public.aura_admin_attempts enable row level security;
alter table public.aura_groups enable row level security;
alter table public.aura_members enable row level security;
alter table public.aura_ratings enable row level security;
alter table public.aura_visitors enable row level security;
alter table public.aura_shares enable row level security;
alter table public.aura_admin_keys enable row level security;

-- The open board on the landing page.
insert into public.aura_groups (code, name) values ('EVERYONE', 'Everyone') on conflict do nothing;

-- ---------------------------------------------------------------------------
-- helpers (not callable from the website)
-- ---------------------------------------------------------------------------

create or replace function public.aura__clean_name(p_value text, p_label text)
returns text language plpgsql immutable set search_path = '' as $$
declare
  v text := btrim(regexp_replace(regexp_replace(coalesce(p_value, ''), '[[:cntrl:]]', '', 'g'), '\s+', ' ', 'g'));
begin
  if v = '' then raise exception '% can''t be empty.', p_label; end if;
  if char_length(v) > 24 then raise exception '% must be 24 characters or fewer.', p_label; end if;
  return v;
end $$;

create or replace function public.aura__add_member(p_code text, p_name text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_name text := public.aura__clean_name(p_name, 'Your name');
  v_cap integer := case when p_code = 'EVERYONE' then 5000 else 200 end;
  v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_id bigint;
begin
  if (select count(*) from public.aura_members where group_code = p_code) >= v_cap then
    raise exception 'This board is full.';
  end if;
  begin
    insert into public.aura_members (group_code, name, token) values (p_code, v_name, v_token) returning id into v_id;
  exception when unique_violation then
    raise exception 'That name is taken here. Add a surname, initial or nickname.';
  end;
  return jsonb_build_object('token', v_token, 'member', jsonb_build_object('id', v_id, 'name', v_name));
end $$;

create or replace function public.aura__view(p_code text, p_token text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_group public.aura_groups;
  v_me bigint;
  v_members jsonb;
  v_mine jsonb;
begin
  select * into v_group from public.aura_groups where code = upper(coalesce(p_code, ''));
  if not found then raise exception 'Squad not found. Check the link or code and try again.'; end if;

  if p_token is not null then
    select id into v_me from public.aura_members where group_code = v_group.code and token = p_token;
  end if;

  select coalesce(jsonb_agg(row_json order by score desc nulls last, n desc, name), '[]'::jsonb)
  into v_members
  from (
    select s.name, s.n, s.score,
      jsonb_build_object(
        'id', s.id, 'name', s.name, 'count', s.n, 'score', s.score,
        'factors', jsonb_build_object(
          'rizz', round(s.rizz, 1), 'drip', round(s.drip, 1), 'humor', round(s.humor, 1),
          'loyalty', round(s.loyalty, 1), 'brains', round(s.brains, 1), 'vibes', round(s.vibes, 1))
      ) as row_json
    from (
      select m.id, m.name, count(r.rater_id)::int as n,
        avg(r.rizz) as rizz, avg(r.drip) as drip, avg(r.humor) as humor,
        avg(r.loyalty) as loyalty, avg(r.brains) as brains, avg(r.vibes) as vibes,
        -- Aura score: average of the six factor averages, scaled to 0-1000.
        round((avg(r.rizz) + avg(r.drip) + avg(r.humor) + avg(r.loyalty) + avg(r.brains) + avg(r.vibes)) / 6 * 100)::int as score
      from public.aura_members m
      left join public.aura_ratings r on r.target_id = m.id
      where m.group_code = v_group.code
      group by m.id
    ) s
  ) t;

  select coalesce(jsonb_object_agg(r.target_id::text, jsonb_build_object(
    'rizz', r.rizz, 'drip', r.drip, 'humor', r.humor, 'loyalty', r.loyalty, 'brains', r.brains, 'vibes', r.vibes)), '{}'::jsonb)
  into v_mine
  from public.aura_ratings r where r.rater_id = v_me;

  return jsonb_build_object('code', v_group.code, 'name', v_group.name, 'members', v_members, 'me', v_me, 'myRatings', v_mine);
end $$;

-- ---------------------------------------------------------------------------
-- functions the website calls
-- ---------------------------------------------------------------------------

create or replace function public.aura_group(p_code text, p_token text default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select public.aura__view(p_code, p_token);
$$;

create or replace function public.aura_create_group(p_group_name text, p_name text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_group_name text := public.aura__clean_name(p_group_name, 'Squad name');
  v_alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_code text;
begin
  perform public.aura__clean_name(p_name, 'Your name');
  loop
    -- 8 characters from a cryptographically secure source, so codes can't be guessed.
    select string_agg(substr(v_alphabet, 1 + get_byte(uuid_send(gen_random_uuid()), i) % length(v_alphabet), 1), '')
    into v_code from generate_series(0, 7) as i;
    begin
      insert into public.aura_groups (code, name) values (v_code, v_group_name);
      exit;
    exception when unique_violation then
      -- extremely unlikely: try another code
    end;
  end loop;
  return jsonb_build_object('code', v_code) || public.aura__add_member(v_code, p_name);
end $$;

create or replace function public.aura_join(p_code text, p_name text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_code text;
begin
  select code into v_code from public.aura_groups where code = upper(coalesce(p_code, ''));
  if not found then raise exception 'Squad not found. Check the link or code and try again.'; end if;
  return public.aura__add_member(v_code, p_name);
end $$;

create or replace function public.aura_rate(p_code text, p_token text, p_target bigint, p_scores jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_code text := upper(coalesce(p_code, ''));
  v_me bigint;
  v integer[];
  k text;
  n numeric;
begin
  select id into v_me from public.aura_members where group_code = v_code and token = p_token;
  if v_me is null then raise exception 'Pull up to the board first, then rate.'; end if;
  if not exists (select 1 from public.aura_members where group_code = v_code and id = p_target) then
    raise exception 'That person isn''t on this board.';
  end if;
  if p_target = v_me then raise exception 'Nice try. You can''t farm your own aura.'; end if;

  foreach k in array array['rizz', 'drip', 'humor', 'loyalty', 'brains', 'vibes'] loop
    if jsonb_typeof(p_scores -> k) is distinct from 'number' then
      raise exception 'Each rating must be between 1 and 10.';
    end if;
    n := (p_scores ->> k)::numeric;
    if n <> trunc(n) or n < 1 or n > 10 then raise exception 'Each rating must be between 1 and 10.'; end if;
    v := v || n::int;
  end loop;

  insert into public.aura_ratings (rater_id, target_id, rizz, drip, humor, loyalty, brains, vibes)
  values (v_me, p_target, v[1], v[2], v[3], v[4], v[5], v[6])
  on conflict (rater_id, target_id) do update set
    rizz = excluded.rizz, drip = excluded.drip, humor = excluded.humor,
    loyalty = excluded.loyalty, brains = excluded.brains, vibes = excluded.vibes, updated_at = now();

  return public.aura__view(v_code, p_token);
end $$;

-- Usage tracking: p_event is 'visit' (site opened) or 'share' (share button tapped).
create or replace function public.aura_track(
  p_visitor text, p_event text, p_kind text default null, p_code text default null, p_token text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_visitor text := left(coalesce(p_visitor, ''), 64);
  v_member bigint;
begin
  if v_visitor !~ '^[A-Za-z0-9-]{8,64}$' then return; end if;
  if p_event = 'visit' then
    insert into public.aura_visitors (visitor_id) values (v_visitor)
    on conflict (visitor_id) do update set last_seen = now(), visits = public.aura_visitors.visits + 1;
  elsif p_event = 'share' then
    if p_token is not null then
      select id into v_member from public.aura_members where group_code = upper(coalesce(p_code, '')) and token = p_token;
    end if;
    insert into public.aura_shares (member_id, visitor_id, group_code, kind)
    values (v_member, v_visitor, left(upper(coalesce(p_code, '')), 12), left(coalesce(p_kind, 'link'), 20));
  end if;
end $$;

-- Everything the /admin page shows. Needs the admin passcode (a long random
-- secret). Wrong guesses are recorded and throttled: after 8 in 15 minutes
-- further guesses are refused. Failures are returned, not raised, so the
-- attempt record is kept.
create or replace function public.aura_admin(p_key text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_people jsonb;
begin
  -- The right passcode always works, so nobody can lock the owner out by
  -- guessing. Only wrong guesses are counted and throttled; the lock makes the
  -- count-then-record step happen one at a time.
  if not exists (
    select 1 from public.aura_admin_keys
    where key_hash = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex')
  ) then
    perform pg_advisory_xact_lock(hashtext('aura_admin_attempts'));
    if (select count(*) from public.aura_admin_attempts where created_at > now() - interval '15 minutes') >= 8 then
      return jsonb_build_object('error', 'Too many wrong attempts. Try again in 15 minutes.');
    end if;
    insert into public.aura_admin_attempts default values;
    delete from public.aura_admin_attempts where created_at < now() - interval '1 day';
    return jsonb_build_object('error', 'Wrong passcode.');
  end if;

  select coalesce(jsonb_agg(p order by p.joined desc), '[]'::jsonb) into v_people
  from (
    select m.id, m.name, g.name as board, m.group_code as code, m.created_at as joined,
      (select count(*) from public.aura_ratings r where r.rater_id = m.id) as given,
      (select count(*) from public.aura_ratings r where r.target_id = m.id) as received,
      (select count(*) from public.aura_shares s where s.member_id = m.id) as shares
    from public.aura_members m join public.aura_groups g on g.code = m.group_code
    order by m.created_at desc
    limit 2000
  ) p;

  return jsonb_build_object(
    'visitors', (select count(*) from public.aura_visitors),
    'visitorsToday', (select count(*) from public.aura_visitors where last_seen >= date_trunc('day', now())),
    'people', (select count(*) from public.aura_members),
    'publicPeople', (select count(*) from public.aura_members where group_code = 'EVERYONE'),
    'peopleToday', (select count(*) from public.aura_members where created_at >= date_trunc('day', now())),
    'squads', (select count(*) from public.aura_groups where code <> 'EVERYONE'),
    'ratings', (select count(*) from public.aura_ratings),
    'shares', (select count(*) from public.aura_shares),
    'sharers', (select count(distinct coalesce(member_id::text, visitor_id)) from public.aura_shares),
    'list', v_people);
end $$;

-- Only the six website functions are callable with the public key.
revoke all on all functions in schema public from public;
revoke execute on function
  public.aura__clean_name(text, text), public.aura__add_member(text, text), public.aura__view(text, text)
  from anon, authenticated;
grant execute on function
  public.aura_group(text, text), public.aura_create_group(text, text), public.aura_join(text, text),
  public.aura_rate(text, text, bigint, jsonb), public.aura_track(text, text, text, text, text), public.aura_admin(text)
  to anon, authenticated;
