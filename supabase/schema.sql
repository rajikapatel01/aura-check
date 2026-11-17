-- Aura Check database. Tables live in the private "aura" schema, which the
-- Supabase API does not expose. The server only calls the public.aura_*
-- functions below, so every rule is enforced here, not just in server.js.

create schema if not exists aura;

create table aura.groups (
  code text primary key,
  name text not null check (char_length(name) between 1 and 24),
  created_at timestamptz not null default now()
);

create table aura.members (
  id bigint generated always as identity primary key,
  group_code text not null references aura.groups (code),
  name text not null check (char_length(name) between 1 and 24),
  emoji text not null,
  token text not null unique,
  created_at timestamptz not null default now()
);
create unique index members_group_name_key on aura.members (group_code, lower(name));

create table aura.ratings (
  rater_id bigint not null references aura.members (id),
  target_id bigint not null references aura.members (id),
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
create index ratings_target_id_idx on aura.ratings (target_id);

alter table aura.groups enable row level security;
alter table aura.members enable row level security;
alter table aura.ratings enable row level security;

-- The public board on the landing page: one built-in group that anyone can join.
insert into aura.groups (code, name) values ('EVERYONE', 'Everyone');

-- Errors meant for the user are raised as SQLSTATE PTxxx, which the Supabase
-- API turns into HTTP status xxx. server.js passes those messages through.

create function aura.add_member(p_code text, p_name text) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_cap constant int := case when p_code = 'EVERYONE' then 5000 else 200 end;
  v_emojis constant text[] := array['🦄','🐯','🦊','🐼','🐸','🦋','🐙','🦁','🐨','🐬','🦉','🐲','🌻','🍉','🪐','⚡','🔥','🌈','🍀','🎧'];
  v_token constant text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_emoji text;
  v_id bigint;
begin
  if (select count(*) from aura.members where group_code = p_code) >= v_cap then
    raise sqlstate 'PT400' using message = 'This board is full.';
  end if;
  v_emoji := v_emojis[1 + floor(random() * array_length(v_emojis, 1))::int];
  begin
    insert into aura.members (group_code, name, emoji, token)
    values (p_code, p_name, v_emoji, v_token) returning id into v_id;
  exception when unique_violation then
    raise sqlstate 'PT409' using message = 'That name is taken here. Add a surname, initial or nickname.';
  end;
  return jsonb_build_object('token', v_token,
    'member', jsonb_build_object('id', v_id, 'name', p_name, 'emoji', v_emoji));
end $$;

create function public.aura_create_group(p_group_name text, p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_bytes bytea;
  v_code text;
begin
  loop
    v_bytes := uuid_send(gen_random_uuid()); -- the first six bytes are all random
    v_code := '';
    for i in 0..5 loop
      v_code := v_code || substr(v_alphabet, 1 + get_byte(v_bytes, i) % length(v_alphabet), 1);
    end loop;
    begin
      insert into aura.groups (code, name) values (v_code, p_group_name);
      exit;
    exception when unique_violation then
      null; -- code already used, pick another
    end;
  end loop;
  return jsonb_build_object('code', v_code) || aura.add_member(v_code, p_name);
end $$;

create function public.aura_join(p_code text, p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_code text;
begin
  select code into v_code from aura.groups where code = upper(p_code);
  if not found then
    raise sqlstate 'PT404' using message = 'Squad not found. Check the link or code and try again.';
  end if;
  return aura.add_member(v_code, p_name);
end $$;

-- The board for one group: per-member averages, plus the caller's own ratings
-- when p_token belongs to a member. server.js turns the averages into scores.
create function public.aura_board(p_code text, p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_group aura.groups;
  v_me bigint;
begin
  select * into v_group from aura.groups where code = upper(p_code);
  if not found then
    raise sqlstate 'PT404' using message = 'Squad not found. Check the link or code and try again.';
  end if;
  select id into v_me from aura.members where group_code = v_group.code and token = p_token;
  return jsonb_build_object(
    'code', v_group.code,
    'name', v_group.name,
    'me', v_me,
    'members', coalesce((
      select jsonb_agg(to_jsonb(b)) from (
        select m.id, m.name, m.emoji, count(r.rater_id) as count,
               avg(r.rizz) as rizz, avg(r.drip) as drip, avg(r.humor) as humor,
               avg(r.loyalty) as loyalty, avg(r.brains) as brains, avg(r.vibes) as vibes
        from aura.members m left join aura.ratings r on r.target_id = m.id
        where m.group_code = v_group.code
        group by m.id
      ) b), '[]'::jsonb),
    'myRatings', coalesce((
      select jsonb_object_agg(r.target_id::text, jsonb_build_object(
        'rizz', r.rizz, 'drip', r.drip, 'humor', r.humor,
        'loyalty', r.loyalty, 'brains', r.brains, 'vibes', r.vibes))
      from aura.ratings r where r.rater_id = v_me), '{}'::jsonb));
end $$;

create function public.aura_rate(
  p_code text, p_token text, p_target_id bigint,
  p_rizz int, p_drip int, p_humor int, p_loyalty int, p_brains int, p_vibes int
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_code text;
  v_me bigint;
begin
  select code into v_code from aura.groups where code = upper(p_code);
  if not found then
    raise sqlstate 'PT404' using message = 'Squad not found. Check the link or code and try again.';
  end if;
  select id into v_me from aura.members where group_code = v_code and token = p_token;
  if not found then
    raise sqlstate 'PT401' using message = 'Pull up to the squad first, then rate.';
  end if;
  if not exists (select 1 from aura.members where group_code = v_code and id = p_target_id) then
    raise sqlstate 'PT404' using message = 'That person isn''t in this squad.';
  end if;
  if p_target_id = v_me then
    raise sqlstate 'PT400' using message = 'Nice try. You can''t farm your own aura.';
  end if;
  if least(p_rizz, p_drip, p_humor, p_loyalty, p_brains, p_vibes) < 1
     or greatest(p_rizz, p_drip, p_humor, p_loyalty, p_brains, p_vibes) > 10
     or num_nulls(p_rizz, p_drip, p_humor, p_loyalty, p_brains, p_vibes) > 0 then
    raise sqlstate 'PT400' using message = 'Each rating must be between 1 and 10.';
  end if;
  insert into aura.ratings (rater_id, target_id, rizz, drip, humor, loyalty, brains, vibes)
  values (v_me, p_target_id, p_rizz, p_drip, p_humor, p_loyalty, p_brains, p_vibes)
  on conflict (rater_id, target_id) do update set
    rizz = excluded.rizz, drip = excluded.drip, humor = excluded.humor,
    loyalty = excluded.loyalty, brains = excluded.brains, vibes = excluded.vibes,
    updated_at = now();
  return public.aura_board(v_code, p_token);
end $$;

-- Only the API's anonymous role (the publishable key) may call the functions.
revoke execute on function
  public.aura_create_group(text, text),
  public.aura_join(text, text),
  public.aura_board(text, text),
  public.aura_rate(text, text, bigint, int, int, int, int, int, int)
from public, authenticated;
grant execute on function
  public.aura_create_group(text, text),
  public.aura_join(text, text),
  public.aura_board(text, text),
  public.aura_rate(text, text, bigint, int, int, int, int, int, int)
to anon, service_role;
