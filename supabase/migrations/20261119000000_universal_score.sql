-- Universal aura score + private squad scores.
--
-- A "person" ties together the names one browser uses on different boards, so
-- the open board can show one universal score built from every rating that
-- person received anywhere. Inside a squad, each member only gets their own
-- score back; everyone else's stays hidden.

alter table public.aura_members add column if not exists person text;
create index if not exists aura_members_person on public.aura_members (person) where person is not null;

-- The browser keeps a random secret; only its hash is stored. A membership can
-- only be linked by whoever holds that membership's token.
create or replace function public.aura_link(p_person text, p_tokens text[])
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_person text;
begin
  if p_person is null or length(p_person) < 20 or length(p_person) > 100 then return; end if;
  if p_tokens is null or coalesce(array_length(p_tokens, 1), 0) = 0 or array_length(p_tokens, 1) > 30 then return; end if;
  v_person := encode(sha256(convert_to(p_person, 'UTF8')), 'hex');
  update public.aura_members set person = v_person
  where token = any(p_tokens) and person is distinct from v_person;
end $$;

create or replace function public.aura__view(p_code text, p_token text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_group public.aura_groups;
  v_open boolean;
  v_me bigint;
  v_members jsonb;
  v_mine jsonb;
begin
  select * into v_group from public.aura_groups where code = upper(coalesce(p_code, ''));
  if not found then raise exception 'Squad not found. Check the link or code and try again.'; end if;
  v_open := v_group.code = 'EVERYONE';

  if p_token is not null then
    select id into v_me from public.aura_members where group_code = v_group.code and token = p_token;
  end if;

  -- Open board: ranked by universal score. Squads: A to Z, so the order gives nothing away.
  select coalesce(jsonb_agg(row_json order by
    case when v_open then score end desc nulls last,
    case when v_open then n end desc nulls last,
    lower(name), id), '[]'::jsonb)
  into v_members
  from (
    select s.id, s.name, s.n, s.score,
      case when v_open or s.id = v_me then
        jsonb_build_object(
          'id', s.id, 'name', s.name, 'count', s.n, 'score', s.score,
          'factors', jsonb_build_object(
            'rizz', round(s.rizz, 1), 'drip', round(s.drip, 1), 'humor', round(s.humor, 1),
            'loyalty', round(s.loyalty, 1), 'brains', round(s.brains, 1), 'vibes', round(s.vibes, 1)))
      else
        jsonb_build_object('id', s.id, 'name', s.name, 'count', null, 'score', null, 'factors', null)
      end as row_json
    from (
      select m.id, m.name, count(r.rater_id)::int as n,
        avg(r.rizz) as rizz, avg(r.drip) as drip, avg(r.humor) as humor,
        avg(r.loyalty) as loyalty, avg(r.brains) as brains, avg(r.vibes) as vibes,
        -- Aura score: average of the six factor averages, scaled to 0-1000.
        round((avg(r.rizz) + avg(r.drip) + avg(r.humor) + avg(r.loyalty) + avg(r.brains) + avg(r.vibes)) / 6 * 100)::int as score
      from public.aura_members m
      -- On the open board a person's score counts the ratings from all their boards.
      join public.aura_members x on x.id = m.id or (v_open and m.person is not null and x.person = m.person)
      left join public.aura_ratings r on r.target_id = x.id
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

revoke all on function public.aura_link(text, text[]) from public;
revoke execute on function public.aura__view(text, text) from public, anon, authenticated;
grant execute on function public.aura_link(text, text[]) to anon, authenticated;
