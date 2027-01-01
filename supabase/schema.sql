-- Secret Santa Database Schema & Secure RPC Functions
-- Applied to Supabase project: svzhbdvjfsbdpetkrhjk

create extension if not exists pgcrypto with schema extensions;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- ============================================================
-- 1. Tables & Foreign Key Indexes
-- ============================================================

create table if not exists public.groups (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  title text not null,
  organizer_name text not null,
  admin_pin_hash text not null,
  budget text default '',
  exchange_date date,
  location text default '',
  notes text default '',
  status text not null default 'open' check (status in ('open', 'drawn')),
  created_at timestamptz not null default now()
);

create table if not exists public.participants (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  name text not null,
  name_key text not null,
  pin_hash text not null,
  reveal_token text not null unique,
  wishlist text default '',
  dislikes text default '',
  gift_links text default '',
  created_at timestamptz not null default now(),
  unique (group_id, name_key)
);

create table if not exists public.exclusions (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  giver_id uuid not null references public.participants(id) on delete cascade,
  excluded_recipient_id uuid not null references public.participants(id) on delete cascade,
  created_at timestamptz not null default now(),
  check (giver_id <> excluded_recipient_id),
  unique (group_id, giver_id, excluded_recipient_id)
);

create table if not exists public.matches (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  giver_id uuid not null references public.participants(id) on delete cascade,
  recipient_id uuid not null references public.participants(id) on delete cascade,
  created_at timestamptz not null default now(),
  check (giver_id <> recipient_id),
  unique (group_id, giver_id),
  unique (group_id, recipient_id)
);

create index if not exists idx_exclusions_giver_id on public.exclusions(giver_id);
create index if not exists idx_exclusions_excluded_recipient_id on public.exclusions(excluded_recipient_id);
create index if not exists idx_matches_giver_id on public.matches(giver_id);
create index if not exists idx_matches_recipient_id on public.matches(recipient_id);

-- ============================================================
-- 2. Row Level Security (block direct table reads/writes)
--    All access goes through verified SECURITY DEFINER RPCs
--    so participants cannot peek at matches or PIN hashes.
-- ============================================================

alter table public.groups enable row level security;
alter table public.participants enable row level security;
alter table public.exclusions enable row level security;
alter table public.matches enable row level security;

revoke all on public.groups from anon, authenticated;
revoke all on public.participants from anon, authenticated;
revoke all on public.exclusions from anon, authenticated;
revoke all on public.matches from anon, authenticated;

-- ============================================================
-- 3. Internal Helper Functions (non-exposed private schema)
-- ============================================================

create or replace function private.generate_group_code()
returns text
language plpgsql
security definer
set search_path = public, private, extensions
as $$
declare
  chars constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  candidate text;
  i int;
  byte_val int;
begin
  loop
    candidate := '';
    for i in 1..6 loop
      byte_val := get_byte(gen_random_bytes(1), 0);
      candidate := candidate || substr(chars, (byte_val % length(chars)) + 1, 1);
    end loop;
    exit when not exists (select 1 from public.groups where code = candidate);
  end loop;
  return candidate;
end;
$$;

create or replace function private.verify_admin_group(p_code text, p_admin_pin text)
returns public.groups
language plpgsql
security definer
set search_path = public, private, extensions
as $$
declare
  v_group public.groups;
begin
  select * into v_group
  from public.groups
  where code = upper(trim(p_code));

  if not found then
    raise exception 'Group not found.';
  end if;

  if p_admin_pin is null or crypt(trim(p_admin_pin), v_group.admin_pin_hash) <> v_group.admin_pin_hash then
    raise exception 'Invalid organizer PIN.';
  end if;

  return v_group;
end;
$$;

create or replace function private.solve_santa_assignment(
  p_remaining_givers uuid[],
  p_available_recipients uuid[],
  p_excluded_pairs text[]
)
returns uuid[]
language plpgsql
security definer
set search_path = public, private, extensions
as $$
declare
  v_count int := coalesce(array_length(p_remaining_givers, 1), 0);
  v_best_idx int := 1;
  v_best_count int := 1000000;
  v_best_candidates uuid[] := '{}';
  v_idx int;
  v_giver uuid;
  v_candidates uuid[];
  v_candidate uuid;
  v_next_givers uuid[];
  v_next_available uuid[];
  v_sub_result uuid[];
  v_result uuid[];
begin
  if v_count = 0 then
    return array[]::uuid[];
  end if;

  -- Minimum Remaining Values (MRV) heuristic: pick the most constrained giver first
  for v_idx in 1..v_count loop
    v_giver := p_remaining_givers[v_idx];
    select coalesce(array_agg(r order by random()), array[]::uuid[])
    into v_candidates
    from unnest(p_available_recipients) as r
    where r <> v_giver
      and not ((v_giver::text || ':' || r::text) = any(p_excluded_pairs));

    if coalesce(array_length(v_candidates, 1), 0) = 0 then
      return null;
    end if;

    if array_length(v_candidates, 1) < v_best_count then
      v_best_count := array_length(v_candidates, 1);
      v_best_idx := v_idx;
      v_best_candidates := v_candidates;
    end if;
  end loop;

  v_giver := p_remaining_givers[v_best_idx];

  v_next_givers := array[]::uuid[];
  for v_idx in 1..v_count loop
    if v_idx <> v_best_idx then
      v_next_givers := array_append(v_next_givers, p_remaining_givers[v_idx]);
    end if;
  end loop;

  foreach v_candidate in array v_best_candidates loop
    select coalesce(array_agg(r), array[]::uuid[])
    into v_next_available
    from unnest(p_available_recipients) as r
    where r <> v_candidate;

    v_sub_result := private.solve_santa_assignment(v_next_givers, v_next_available, p_excluded_pairs);

    if v_sub_result is not null then
      v_result := array[]::uuid[];
      if v_best_idx > 1 then
        v_result := v_sub_result[1:(v_best_idx - 1)];
      end if;
      v_result := array_append(v_result, v_candidate);
      if v_best_idx <= coalesce(array_length(v_sub_result, 1), 0) then
        v_result := v_result || v_sub_result[v_best_idx:array_length(v_sub_result, 1)];
      end if;
      return v_result;
    end if;
  end loop;

  return null;
end;
$$;

revoke all on function private.generate_group_code() from public, anon, authenticated;
revoke all on function private.verify_admin_group(text, text) from public, anon, authenticated;
revoke all on function private.solve_santa_assignment(uuid[], uuid[], text[]) from public, anon, authenticated;

-- ============================================================
-- 4. Public & Participant RPCs
-- ============================================================

create or replace function public.create_group(
  p_title text,
  p_organizer_name text,
  p_admin_pin text,
  p_budget text default '',
  p_exchange_date date default null,
  p_location text default '',
  p_notes text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions
as $$
declare
  v_code text;
  v_group public.groups;
begin
  if length(trim(coalesce(p_title, ''))) < 2 then
    raise exception 'Please enter an event name.';
  end if;
  if length(trim(coalesce(p_organizer_name, ''))) < 2 then
    raise exception 'Please enter the organizer name.';
  end if;
  if length(trim(coalesce(p_admin_pin, ''))) < 4 then
    raise exception 'Organizer PIN must be at least 4 characters.';
  end if;

  v_code := private.generate_group_code();

  insert into public.groups (
    code, title, organizer_name, admin_pin_hash, budget, exchange_date, location, notes
  )
  values (
    v_code,
    trim(p_title),
    trim(p_organizer_name),
    crypt(trim(p_admin_pin), gen_salt('bf')),
    trim(coalesce(p_budget, '')),
    p_exchange_date,
    trim(coalesce(p_location, '')),
    trim(coalesce(p_notes, ''))
  )
  returning * into v_group;

  return jsonb_build_object(
    'code', v_group.code,
    'title', v_group.title,
    'organizer_name', v_group.organizer_name,
    'budget', v_group.budget,
    'exchange_date', v_group.exchange_date,
    'location', v_group.location,
    'notes', v_group.notes,
    'status', v_group.status
  );
end;
$$;

create or replace function public.get_group_public(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions
as $$
declare
  v_group public.groups;
  v_participants jsonb;
begin
  select * into v_group
  from public.groups
  where code = upper(trim(coalesce(p_code, '')));

  if not found then
    raise exception 'Group not found. Double-check the group code.';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', p.id,
        'name', p.name,
        'has_wishlist', (length(trim(coalesce(p.wishlist, ''))) > 0 or length(trim(coalesce(p.gift_links, ''))) > 0)
      ) order by p.created_at asc
    ),
    '[]'::jsonb
  )
  into v_participants
  from public.participants p
  where p.group_id = v_group.id;

  return jsonb_build_object(
    'code', v_group.code,
    'title', v_group.title,
    'organizer_name', v_group.organizer_name,
    'budget', v_group.budget,
    'exchange_date', v_group.exchange_date,
    'location', v_group.location,
    'notes', v_group.notes,
    'status', v_group.status,
    'participants', v_participants
  );
end;
$$;

create or replace function public.join_group(
  p_code text,
  p_name text,
  p_pin text,
  p_wishlist text default '',
  p_dislikes text default '',
  p_gift_links text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions
as $$
declare
  v_group public.groups;
  v_clean_name text := trim(coalesce(p_name, ''));
  v_name_key text := lower(trim(coalesce(p_name, '')));
  v_token text;
  v_participant public.participants;
begin
  select * into v_group
  from public.groups
  where code = upper(trim(coalesce(p_code, '')));

  if not found then
    raise exception 'Group not found.';
  end if;

  if v_group.status <> 'open' then
    raise exception 'Names have already been drawn for this group.';
  end if;

  if length(v_clean_name) < 2 then
    raise exception 'Please enter your name.';
  end if;

  if length(trim(coalesce(p_pin, ''))) < 4 then
    raise exception 'Your personal PIN must be at least 4 characters.';
  end if;

  if exists (
    select 1 from public.participants
    where group_id = v_group.id and name_key = v_name_key
  ) then
    raise exception 'Someone with that name has already joined this group.';
  end if;

  v_token := encode(gen_random_bytes(16), 'hex');

  insert into public.participants (
    group_id, name, name_key, pin_hash, reveal_token, wishlist, dislikes, gift_links
  )
  values (
    v_group.id,
    v_clean_name,
    v_name_key,
    crypt(trim(p_pin), gen_salt('bf')),
    v_token,
    trim(coalesce(p_wishlist, '')),
    trim(coalesce(p_dislikes, '')),
    trim(coalesce(p_gift_links, ''))
  )
  returning * into v_participant;

  return jsonb_build_object(
    'id', v_participant.id,
    'name', v_participant.name,
    'reveal_token', v_participant.reveal_token,
    'wishlist', v_participant.wishlist,
    'dislikes', v_participant.dislikes,
    'gift_links', v_participant.gift_links
  );
end;
$$;

create or replace function public.get_participant_portal(
  p_code text,
  p_name text default null,
  p_pin text default null,
  p_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions
as $$
declare
  v_group public.groups;
  v_participant public.participants;
  v_recipient public.participants;
  v_match jsonb := null;
begin
  select * into v_group
  from public.groups
  where code = upper(trim(coalesce(p_code, '')));

  if not found then
    raise exception 'Group not found.';
  end if;

  if p_token is not null and length(trim(p_token)) > 0 then
    select * into v_participant
    from public.participants
    where group_id = v_group.id and reveal_token = trim(p_token);

    if not found then
      raise exception 'Personal link is not valid for this group.';
    end if;
  else
    select * into v_participant
    from public.participants
    where group_id = v_group.id and name_key = lower(trim(coalesce(p_name, '')));

    if not found or p_pin is null or crypt(trim(p_pin), v_participant.pin_hash) <> v_participant.pin_hash then
      raise exception 'Name or personal PIN does not match.';
    end if;
  end if;

  if v_group.status = 'drawn' then
    select r.* into v_recipient
    from public.matches m
    join public.participants r on r.id = m.recipient_id
    where m.group_id = v_group.id and m.giver_id = v_participant.id;

    if found then
      v_match := jsonb_build_object(
        'name', v_recipient.name,
        'wishlist', v_recipient.wishlist,
        'dislikes', v_recipient.dislikes,
        'gift_links', v_recipient.gift_links
      );
    end if;
  end if;

  return jsonb_build_object(
    'group', jsonb_build_object(
      'code', v_group.code,
      'title', v_group.title,
      'budget', v_group.budget,
      'exchange_date', v_group.exchange_date,
      'location', v_group.location,
      'notes', v_group.notes,
      'status', v_group.status
    ),
    'participant', jsonb_build_object(
      'id', v_participant.id,
      'name', v_participant.name,
      'reveal_token', v_participant.reveal_token,
      'wishlist', v_participant.wishlist,
      'dislikes', v_participant.dislikes,
      'gift_links', v_participant.gift_links
    ),
    'match', v_match
  );
end;
$$;

create or replace function public.update_participant_wishlist(
  p_code text,
  p_token text,
  p_wishlist text default '',
  p_dislikes text default '',
  p_gift_links text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions
as $$
declare
  v_group public.groups;
  v_participant public.participants;
begin
  select * into v_group
  from public.groups
  where code = upper(trim(coalesce(p_code, '')));

  if not found then
    raise exception 'Group not found.';
  end if;

  update public.participants
  set
    wishlist = trim(coalesce(p_wishlist, '')),
    dislikes = trim(coalesce(p_dislikes, '')),
    gift_links = trim(coalesce(p_gift_links, ''))
  where group_id = v_group.id and reveal_token = trim(coalesce(p_token, ''))
  returning * into v_participant;

  if not found then
    raise exception 'Could not verify participant.';
  end if;

  return jsonb_build_object(
    'id', v_participant.id,
    'name', v_participant.name,
    'wishlist', v_participant.wishlist,
    'dislikes', v_participant.dislikes,
    'gift_links', v_participant.gift_links
  );
end;
$$;

-- ============================================================
-- 5. Organizer (Admin) RPCs
-- ============================================================

create or replace function public.admin_get_group(p_code text, p_admin_pin text)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions
as $$
declare
  v_group public.groups;
  v_participants jsonb;
  v_exclusions jsonb;
begin
  v_group := private.verify_admin_group(p_code, p_admin_pin);

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', p.id,
        'name', p.name,
        'reveal_token', p.reveal_token,
        'has_wishlist', (length(trim(coalesce(p.wishlist, ''))) > 0 or length(trim(coalesce(p.gift_links, ''))) > 0),
        'created_at', p.created_at
      ) order by p.created_at asc
    ),
    '[]'::jsonb
  )
  into v_participants
  from public.participants p
  where p.group_id = v_group.id;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', e.id,
        'giver_id', e.giver_id,
        'giver_name', g.name,
        'excluded_recipient_id', e.excluded_recipient_id,
        'excluded_recipient_name', r.name
      ) order by g.name asc, r.name asc
    ),
    '[]'::jsonb
  )
  into v_exclusions
  from public.exclusions e
  join public.participants g on g.id = e.giver_id
  join public.participants r on r.id = e.excluded_recipient_id
  where e.group_id = v_group.id;

  return jsonb_build_object(
    'group', jsonb_build_object(
      'code', v_group.code,
      'title', v_group.title,
      'organizer_name', v_group.organizer_name,
      'budget', v_group.budget,
      'exchange_date', v_group.exchange_date,
      'location', v_group.location,
      'notes', v_group.notes,
      'status', v_group.status
    ),
    'participants', v_participants,
    'exclusions', v_exclusions
  );
end;
$$;

create or replace function public.admin_update_event(
  p_code text,
  p_admin_pin text,
  p_title text,
  p_budget text default '',
  p_exchange_date date default null,
  p_location text default '',
  p_notes text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions
as $$
declare
  v_group public.groups;
begin
  v_group := private.verify_admin_group(p_code, p_admin_pin);

  if length(trim(coalesce(p_title, ''))) < 2 then
    raise exception 'Event name cannot be empty.';
  end if;

  update public.groups
  set
    title = trim(p_title),
    budget = trim(coalesce(p_budget, '')),
    exchange_date = p_exchange_date,
    location = trim(coalesce(p_location, '')),
    notes = trim(coalesce(p_notes, ''))
  where id = v_group.id;

  return public.admin_get_group(p_code, p_admin_pin);
end;
$$;

create or replace function public.admin_remove_participant(
  p_code text,
  p_admin_pin text,
  p_participant_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions
as $$
declare
  v_group public.groups;
begin
  v_group := private.verify_admin_group(p_code, p_admin_pin);

  if v_group.status <> 'open' then
    raise exception 'Reset the draw before removing participants.';
  end if;

  delete from public.participants
  where id = p_participant_id and group_id = v_group.id;

  return public.admin_get_group(p_code, p_admin_pin);
end;
$$;

create or replace function public.admin_add_exclusion(
  p_code text,
  p_admin_pin text,
  p_giver_id uuid,
  p_excluded_recipient_id uuid,
  p_bidirectional boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions
as $$
declare
  v_group public.groups;
  v_valid_count int;
begin
  v_group := private.verify_admin_group(p_code, p_admin_pin);

  if v_group.status <> 'open' then
    raise exception 'Reset the draw before changing exclusion rules.';
  end if;

  if p_giver_id = p_excluded_recipient_id then
    raise exception 'Select two different people for an exclusion rule.';
  end if;

  select count(*) into v_valid_count
  from public.participants
  where group_id = v_group.id and id in (p_giver_id, p_excluded_recipient_id);

  if v_valid_count <> 2 then
    raise exception 'Both participants must belong to this group.';
  end if;

  insert into public.exclusions (group_id, giver_id, excluded_recipient_id)
  values (v_group.id, p_giver_id, p_excluded_recipient_id)
  on conflict do nothing;

  if p_bidirectional then
    insert into public.exclusions (group_id, giver_id, excluded_recipient_id)
    values (v_group.id, p_excluded_recipient_id, p_giver_id)
    on conflict do nothing;
  end if;

  return public.admin_get_group(p_code, p_admin_pin);
end;
$$;

create or replace function public.admin_remove_exclusion(
  p_code text,
  p_admin_pin text,
  p_exclusion_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions
as $$
declare
  v_group public.groups;
begin
  v_group := private.verify_admin_group(p_code, p_admin_pin);

  if v_group.status <> 'open' then
    raise exception 'Reset the draw before changing exclusion rules.';
  end if;

  delete from public.exclusions
  where id = p_exclusion_id and group_id = v_group.id;

  return public.admin_get_group(p_code, p_admin_pin);
end;
$$;

create or replace function public.admin_draw_names(p_code text, p_admin_pin text)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions
as $$
declare
  v_group public.groups;
  v_givers uuid[];
  v_excluded_pairs text[];
  v_recipients uuid[];
  v_idx int;
begin
  v_group := private.verify_admin_group(p_code, p_admin_pin);

  if v_group.status = 'drawn' then
    raise exception 'Names have already been drawn.';
  end if;

  select coalesce(array_agg(id order by random()), array[]::uuid[])
  into v_givers
  from public.participants
  where group_id = v_group.id;

  if coalesce(array_length(v_givers, 1), 0) < 3 then
    raise exception 'You need at least 3 participants to draw Secret Santa names.';
  end if;

  select coalesce(array_agg(giver_id::text || ':' || excluded_recipient_id::text), array[]::text[])
  into v_excluded_pairs
  from public.exclusions
  where group_id = v_group.id;

  v_recipients := private.solve_santa_assignment(v_givers, v_givers, v_excluded_pairs);

  if v_recipients is null then
    raise exception 'No valid match is possible with the current exclusion rules. Try removing an exclusion.';
  end if;

  delete from public.matches where group_id = v_group.id;

  for v_idx in 1..array_length(v_givers, 1) loop
    insert into public.matches (group_id, giver_id, recipient_id)
    values (v_group.id, v_givers[v_idx], v_recipients[v_idx]);
  end loop;

  update public.groups
  set status = 'drawn'
  where id = v_group.id;

  return public.admin_get_group(p_code, p_admin_pin);
end;
$$;

create or replace function public.admin_reset_draw(p_code text, p_admin_pin text)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions
as $$
declare
  v_group public.groups;
begin
  v_group := private.verify_admin_group(p_code, p_admin_pin);

  delete from public.matches where group_id = v_group.id;

  update public.groups
  set status = 'open'
  where id = v_group.id;

  return public.admin_get_group(p_code, p_admin_pin);
end;
$$;

-- ============================================================
-- 6. Grant Execute Permissions to Browser Clients (anon)
-- ============================================================

revoke execute on function public.create_group(text, text, text, text, date, text, text) from public;
revoke execute on function public.get_group_public(text) from public;
revoke execute on function public.join_group(text, text, text, text, text, text) from public;
revoke execute on function public.get_participant_portal(text, text, text, text) from public;
revoke execute on function public.update_participant_wishlist(text, text, text, text, text) from public;
revoke execute on function public.admin_get_group(text, text) from public;
revoke execute on function public.admin_update_event(text, text, text, text, date, text, text) from public;
revoke execute on function public.admin_remove_participant(text, text, uuid) from public;
revoke execute on function public.admin_add_exclusion(text, text, uuid, uuid, boolean) from public;
revoke execute on function public.admin_remove_exclusion(text, text, uuid) from public;
revoke execute on function public.admin_draw_names(text, text) from public;
revoke execute on function public.admin_reset_draw(text, text) from public;

grant execute on function public.create_group(text, text, text, text, date, text, text) to anon, authenticated;
grant execute on function public.get_group_public(text) to anon, authenticated;
grant execute on function public.join_group(text, text, text, text, text, text) to anon, authenticated;
grant execute on function public.get_participant_portal(text, text, text, text) to anon, authenticated;
grant execute on function public.update_participant_wishlist(text, text, text, text, text) to anon, authenticated;
grant execute on function public.admin_get_group(text, text) to anon, authenticated;
grant execute on function public.admin_update_event(text, text, text, text, date, text, text) to anon, authenticated;
grant execute on function public.admin_remove_participant(text, text, uuid) to anon, authenticated;
grant execute on function public.admin_add_exclusion(text, text, uuid, uuid, boolean) to anon, authenticated;
grant execute on function public.admin_remove_exclusion(text, text, uuid) to anon, authenticated;
grant execute on function public.admin_draw_names(text, text) to anon, authenticated;
grant execute on function public.admin_reset_draw(text, text) to anon, authenticated;

-- ============================================================
-- 7. Host-Managed Names & Tap-Your-Name Reveal Migration
-- ============================================================

alter table public.participants
  add column if not exists opened_at timestamptz;

create or replace function public.open_participant_by_id(
  p_code text,
  p_participant_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions
as $$
declare
  v_group public.groups;
  v_participant public.participants;
  v_recipient public.participants;
  v_match jsonb := null;
begin
  select * into v_group
  from public.groups
  where code = upper(trim(coalesce(p_code, '')));

  if not found then
    raise exception 'Group not found.';
  end if;

  select * into v_participant
  from public.participants
  where group_id = v_group.id and id = p_participant_id;

  if not found then
    raise exception 'Participant not found in this group.';
  end if;

  if v_group.status = 'drawn' then
    select r.* into v_recipient
    from public.matches m
    join public.participants r on r.id = m.recipient_id
    where m.group_id = v_group.id and m.giver_id = v_participant.id;

    if found then
      v_match := jsonb_build_object(
        'name', v_recipient.name,
        'wishlist', v_recipient.wishlist,
        'dislikes', v_recipient.dislikes,
        'gift_links', v_recipient.gift_links
      );
    end if;
  end if;

  return jsonb_build_object(
    'group', jsonb_build_object(
      'code', v_group.code,
      'title', v_group.title,
      'organizer_name', v_group.organizer_name,
      'budget', v_group.budget,
      'exchange_date', v_group.exchange_date,
      'location', v_group.location,
      'notes', v_group.notes,
      'status', v_group.status
    ),
    'participant', jsonb_build_object(
      'id', v_participant.id,
      'name', v_participant.name,
      'reveal_token', v_participant.reveal_token,
      'wishlist', v_participant.wishlist,
      'dislikes', v_participant.dislikes,
      'gift_links', v_participant.gift_links,
      'opened_at', v_participant.opened_at
    ),
    'match', v_match
  );
end;
$$;

create or replace function public.mark_match_opened(
  p_code text,
  p_participant_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions
as $$
declare
  v_group public.groups;
begin
  select * into v_group
  from public.groups
  where code = upper(trim(coalesce(p_code, '')));

  if not found then
    raise exception 'Group not found.';
  end if;

  if v_group.status = 'drawn' then
    update public.participants
    set opened_at = coalesce(opened_at, now())
    where group_id = v_group.id and id = p_participant_id;
  end if;

  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.admin_add_participant(
  p_code text,
  p_admin_pin text,
  p_name text
)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions
as $$
declare
  v_group public.groups;
  v_clean_name text := trim(coalesce(p_name, ''));
  v_name_key text := lower(trim(coalesce(p_name, '')));
  v_token text;
begin
  v_group := private.verify_admin_group(p_code, p_admin_pin);

  if v_group.status <> 'open' then
    raise exception 'Start over / reset the draw before adding new names.';
  end if;

  if length(v_clean_name) < 2 then
    raise exception 'Please enter a name (at least 2 letters).';
  end if;

  if exists (
    select 1 from public.participants
    where group_id = v_group.id and name_key = v_name_key
  ) then
    raise exception '"%" is already on the list.', v_clean_name;
  end if;

  v_token := encode(gen_random_bytes(16), 'hex');

  insert into public.participants (
    group_id, name, name_key, pin_hash, reveal_token
  )
  values (
    v_group.id,
    v_clean_name,
    v_name_key,
    crypt(v_token, gen_salt('bf')),
    v_token
  );

  return public.admin_get_group(p_code, p_admin_pin);
end;
$$;

revoke execute on function public.open_participant_by_id(text, uuid) from public;
revoke execute on function public.mark_match_opened(text, uuid) from public;
revoke execute on function public.admin_add_participant(text, text, text) from public;

grant execute on function public.open_participant_by_id(text, uuid) to anon, authenticated;
grant execute on function public.mark_match_opened(text, uuid) to anon, authenticated;
grant execute on function public.admin_add_participant(text, text, text) to anon, authenticated;

-- ============================================================
-- 8. Single-Name Device Claim Lock & Organizer Unlock
-- ============================================================

alter table public.participants
  add column if not exists claimed_at timestamptz;

drop function if exists public.open_participant_by_id(text, uuid);

create or replace function public.claim_or_open_participant(
  p_code text,
  p_participant_id uuid,
  p_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions
as $$
declare
  v_group public.groups;
  v_participant public.participants;
  v_recipient public.participants;
  v_match jsonb := null;
  v_clean_token text := nullif(trim(coalesce(p_token, '')), '');
begin
  select * into v_group
  from public.groups
  where code = upper(trim(coalesce(p_code, '')));

  if not found then
    raise exception 'Group not found.';
  end if;

  select * into v_participant
  from public.participants
  where group_id = v_group.id and id = p_participant_id;

  if not found then
    raise exception 'Person not found in this group.';
  end if;

  if v_clean_token is not null then
    if v_participant.reveal_token <> v_clean_token then
      raise exception 'This device does not have access to %''s name. Ask the organizer if you need it unlocked.', v_participant.name;
    end if;

    update public.participants
    set
      claimed_at = coalesce(claimed_at, now()),
      opened_at = case when v_group.status = 'drawn' then coalesce(opened_at, now()) else opened_at end
    where id = v_participant.id
    returning * into v_participant;
  else
    update public.participants
    set
      claimed_at = now(),
      opened_at = case when v_group.status = 'drawn' then coalesce(opened_at, now()) else opened_at end
    where id = v_participant.id and claimed_at is null
    returning * into v_participant;

    if not found then
      raise exception 'This name was already opened on another device. Ask the organizer if you switched phones or need it unlocked.';
    end if;
  end if;

  if v_group.status = 'drawn' then
    select r.* into v_recipient
    from public.matches m
    join public.participants r on r.id = m.recipient_id
    where m.group_id = v_group.id and m.giver_id = v_participant.id;

    if found then
      v_match := jsonb_build_object(
        'name', v_recipient.name,
        'wishlist', v_recipient.wishlist,
        'dislikes', v_recipient.dislikes,
        'gift_links', v_recipient.gift_links
      );
    end if;
  end if;

  return jsonb_build_object(
    'group', jsonb_build_object(
      'code', v_group.code,
      'title', v_group.title,
      'organizer_name', v_group.organizer_name,
      'budget', v_group.budget,
      'exchange_date', v_group.exchange_date,
      'location', v_group.location,
      'notes', v_group.notes,
      'status', v_group.status
    ),
    'participant', jsonb_build_object(
      'id', v_participant.id,
      'name', v_participant.name,
      'reveal_token', v_participant.reveal_token,
      'wishlist', v_participant.wishlist,
      'dislikes', v_participant.dislikes,
      'gift_links', v_participant.gift_links,
      'claimed_at', v_participant.claimed_at,
      'opened_at', v_participant.opened_at
    ),
    'match', v_match
  );
end;
$$;

create or replace function public.admin_unlock_participant(
  p_code text,
  p_admin_pin text,
  p_participant_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions
as $$
declare
  v_group public.groups;
  v_new_token text;
begin
  v_group := private.verify_admin_group(p_code, p_admin_pin);

  v_new_token := encode(gen_random_bytes(16), 'hex');

  update public.participants
  set
    claimed_at = null,
    opened_at = null,
    reveal_token = v_new_token
  where group_id = v_group.id and id = p_participant_id;

  return public.admin_get_group(p_code, p_admin_pin);
end;
$$;

revoke execute on function public.claim_or_open_participant(text, uuid, text) from public;
revoke execute on function public.admin_unlock_participant(text, text, uuid) from public;

grant execute on function public.claim_or_open_participant(text, uuid, text) to anon, authenticated;
grant execute on function public.admin_unlock_participant(text, text, uuid) to anon, authenticated;
