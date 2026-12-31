grant usage on schema private to authenticated;

create function private.get_own_doctor_profile()
returns table (
  id bigint,
  user_id uuid,
  first_name text,
  last_name text,
  specialization text,
  phone text,
  email text,
  bio text,
  is_active boolean,
  onboarded_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select d.id, d.user_id, d.first_name, d.last_name, d.specialization,
    d.phone, d.email, d.bio, d.is_active, d.onboarded_at
  from public.doctors d
  join public.profiles p on p.user_id = d.user_id
  where d.user_id = (select auth.uid())
    and p.role = 'doctor';
$$;
revoke all on function private.get_own_doctor_profile() from public, anon;
grant execute on function private.get_own_doctor_profile() to authenticated;

create function private.complete_doctor_onboarding(
  first_name_input text,
  last_name_input text,
  phone_input text,
  bio_input text
)
returns table (
  id bigint,
  user_id uuid,
  first_name text,
  last_name text,
  specialization text,
  phone text,
  email text,
  bio text,
  is_active boolean,
  onboarded_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := (select auth.uid());
  updated_count integer;
begin
  if caller_id is null or not exists (
    select 1 from public.profiles p
    where p.user_id = caller_id and p.role = 'doctor'
  ) then
    raise exception 'Doctor sign-in is required to complete onboarding';
  end if;
  if nullif(btrim(first_name_input), '') is null
    or nullif(btrim(last_name_input), '') is null then
    raise exception 'First and last name are required';
  end if;
  if length(btrim(first_name_input)) > 100 or length(btrim(last_name_input)) > 100 then
    raise exception 'Names must be 100 characters or fewer';
  end if;
  if length(btrim(coalesce(phone_input, ''))) > 40
    or length(btrim(coalesce(bio_input, ''))) > 2000 then
    raise exception 'Phone or biography exceeds the allowed length';
  end if;

  return query
  update public.doctors d
  set first_name = btrim(first_name_input),
      last_name = btrim(last_name_input),
      phone = nullif(btrim(coalesce(phone_input, '')), ''),
      bio = nullif(btrim(coalesce(bio_input, '')), ''),
      onboarded_at = timezone('utc', now()),
      updated_at = timezone('utc', now())
  where d.user_id = caller_id
    and d.onboarded_at is null
  returning d.id, d.user_id, d.first_name, d.last_name, d.specialization,
    d.phone, d.email, d.bio, d.is_active, d.onboarded_at;

  get diagnostics updated_count = row_count;
  if updated_count = 0 then
    raise exception 'Doctor onboarding is already complete or the doctor profile is missing';
  end if;
end;
$$;
revoke all on function private.complete_doctor_onboarding(text, text, text, text) from public, anon;
grant execute on function private.complete_doctor_onboarding(text, text, text, text) to authenticated;

create function private.update_own_doctor_profile(
  phone_input text,
  bio_input text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := (select auth.uid());
begin
  if caller_id is null or not exists (
    select 1 from public.profiles p
    where p.user_id = caller_id and p.role = 'doctor'
  ) then
    raise exception 'Doctor sign-in is required to update this profile';
  end if;
  if length(btrim(coalesce(phone_input, ''))) > 40
    or length(btrim(coalesce(bio_input, ''))) > 2000 then
    raise exception 'Phone or biography exceeds the allowed length';
  end if;

  update public.doctors d
  set phone = nullif(btrim(coalesce(phone_input, '')), ''),
      bio = nullif(btrim(coalesce(bio_input, '')), ''),
      updated_at = timezone('utc', now())
  where d.user_id = caller_id
    and exists (
      select 1 from public.profiles p
      where p.user_id = caller_id and p.role = 'doctor'
    );

  if not found then
    raise exception 'Doctor profile was not found';
  end if;
  return true;
end;
$$;
revoke all on function private.update_own_doctor_profile(text, text) from public, anon;
grant execute on function private.update_own_doctor_profile(text, text) to authenticated;

create or replace function public.get_own_doctor_profile()
returns table (
  id bigint,
  user_id uuid,
  first_name text,
  last_name text,
  specialization text,
  phone text,
  email text,
  bio text,
  is_active boolean,
  onboarded_at timestamptz
)
language sql
stable
security invoker
set search_path = ''
as $$
  select * from private.get_own_doctor_profile();
$$;
revoke all on function public.get_own_doctor_profile() from public, anon;
grant execute on function public.get_own_doctor_profile() to authenticated;

create or replace function public.complete_doctor_onboarding(
  first_name_input text,
  last_name_input text,
  phone_input text,
  bio_input text
)
returns table (
  id bigint,
  user_id uuid,
  first_name text,
  last_name text,
  specialization text,
  phone text,
  email text,
  bio text,
  is_active boolean,
  onboarded_at timestamptz
)
language sql
security invoker
set search_path = ''
as $$
  select * from private.complete_doctor_onboarding($1, $2, $3, $4);
$$;
revoke all on function public.complete_doctor_onboarding(text, text, text, text) from public, anon;
grant execute on function public.complete_doctor_onboarding(text, text, text, text) to authenticated;

create or replace function public.update_own_doctor_profile(
  phone_input text,
  bio_input text
)
returns boolean
language sql
security invoker
set search_path = ''
as $$
  select private.update_own_doctor_profile($1, $2);
$$;
revoke all on function public.update_own_doctor_profile(text, text) from public, anon;
grant execute on function public.update_own_doctor_profile(text, text) to authenticated;