-- Only new gifts have a verified provider ID. Never guess one for an old login.
alter table public.users add column if not exists gift_sleeper_id text;
create unique index if not exists users_gift_sleeper_id
  on public.users(gift_sleeper_id) where gift_sleeper_id is not null;

-- Retire the username-only overload. A stale client must verify again.
drop function if exists public.provision_gift_password(uuid,text,text,text);
create or replace function public.provision_gift_password(
  p_actor uuid, p_username text, p_password_hash text, p_display_name text,
  p_sleeper_user_id text
) returns boolean language plpgsql security definer set search_path = public as $$
declare changed integer;
begin
  if not exists(select 1 from public.app_user_roles where user_id = p_actor and role in ('admin','owner')) then
    raise exception 'Administrator required' using errcode = '42501';
  end if;
  if nullif(btrim(p_username),'') is null or nullif(p_password_hash,'') is null or
     nullif(btrim(p_sleeper_user_id),'') is null or btrim(p_sleeper_user_id) <> p_sleeper_user_id then
    raise exception 'Recipient and password hash required';
  end if;
  -- Preserve case-sensitive legacy keys. A different casing cannot create a second login.
  perform pg_advisory_xact_lock(hashtext(lower(p_username)));
  if exists(select 1 from public.users where lower(sleeper_username) = lower(p_username)
            and sleeper_username <> p_username) then return false; end if;
  insert into public.users(sleeper_username, password_hash, display_name, is_gifted, gift_sleeper_id)
    values(p_username, p_password_hash, p_display_name, true, p_sleeper_user_id)
    on conflict(sleeper_username) do update
      set password_hash = excluded.password_hash, display_name = excluded.display_name,
          is_gifted = true, gift_sleeper_id = excluded.gift_sleeper_id
      where coalesce(public.users.password_hash, '') = ''
        and (public.users.gift_sleeper_id is null or public.users.gift_sleeper_id = excluded.gift_sleeper_id);
  get diagnostics changed = row_count;
  return changed = 1;
exception when unique_violation then
  -- The provider ID was already claimed under a different username.
  return false;
end;
$$;
revoke all on function public.provision_gift_password(uuid,text,text,text,text) from public, anon, authenticated;
grant execute on function public.provision_gift_password(uuid,text,text,text,text) to service_role;
