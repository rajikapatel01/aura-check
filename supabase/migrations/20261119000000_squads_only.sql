-- Squads only: scores are visible to squad members and nobody else.
--
-- The open board is closed. A squad's members and scores are only returned to
-- someone who has joined that squad; everyone else gets the squad name and a
-- head count, which is what the join screen needs.

-- Left over from an earlier draft of this update; harmless if they never existed.
drop function if exists public.aura_link(text, text[]);
drop index if exists public.aura_members_person;
alter table public.aura_members drop column if exists person;

create or replace function public.aura__view(p_code text, p_token text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_group public.aura_groups;
  v_me bigint;
  v_count integer;
  v_members jsonb;
  v_mine jsonb;
begin
  -- 'EVERYONE' was the open board. Joining, rating and viewing all end here, so this closes it.
  select * into v_group from public.aura_groups
  where code = upper(coalesce(p_code, '')) and code <> 'EVERYONE';
  if not found then raise exception 'Squad not found. Check the link or code and try again.'; end if;

  if p_token is not null then
    select id into v_me from public.aura_members where group_code = v_group.code and token = p_token;
  end if;
  select count(*)::int into v_count from public.aura_members where group_code = v_group.code;

  if v_me is null then
    return jsonb_build_object('code', v_group.code, 'name', v_group.name, 'memberCount', v_count,
      'members', '[]'::jsonb, 'me', null, 'myRatings', '{}'::jsonb);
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

  return jsonb_build_object('code', v_group.code, 'name', v_group.name, 'memberCount', v_count,
    'members', v_members, 'me', v_me, 'myRatings', v_mine);
end $$;

create or replace function public.aura_join(p_code text, p_name text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_code text;
begin
  select code into v_code from public.aura_groups
  where code = upper(coalesce(p_code, '')) and code <> 'EVERYONE';
  if not found then raise exception 'Squad not found. Check the link or code and try again.'; end if;
  return public.aura__add_member(v_code, p_name);
end $$;

revoke execute on function public.aura__view(text, text) from public, anon, authenticated;
