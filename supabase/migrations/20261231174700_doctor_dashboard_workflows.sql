alter table public.doctors
  add column bio text;

create table public.doctor_availability_slots (
  id bigint generated always as identity primary key,
  doctor_id bigint not null references public.doctors(id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  clinic_name text not null check (
    clinic_name in ('Reddington Clinic', 'Evercare Hospital', 'Lagos Island Maternity')
  ),
  created_at timestamptz not null default timezone('utc', now()),
  check (ends_at = starts_at + interval '30 minutes'),
  unique (doctor_id, starts_at)
);

create index doctor_availability_slots_doctor_starts_idx
  on public.doctor_availability_slots (doctor_id, starts_at);

alter table public.appointments
  add column availability_slot_id bigint references public.doctor_availability_slots(id),
  add column prescription_items jsonb not null default '[]'::jsonb;

alter table public.queue
  add column diagnosis text,
  add column prescription_items jsonb not null default '[]'::jsonb,
  add column follow_up_at timestamptz;

alter table public.appointments
  drop constraint appointments_status_check;

alter table public.appointments
  add constraint appointments_status_check
  check (status in (
    'scheduled', 'confirmed', 'checked_in', 'in_progress',
    'completed', 'discharged', 'cancelled', 'no_show'
  ));

alter table public.queue
  drop constraint queue_status_check;

alter table public.queue
  add constraint queue_status_check
  check (status in ('waiting', 'called', 'in_service', 'completed', 'discharged', 'cancelled'));

create unique index appointments_active_availability_slot_idx
  on public.appointments (availability_slot_id)
  where availability_slot_id is not null
    and status not in ('cancelled', 'no_show');

alter table public.doctor_availability_slots enable row level security;
revoke all on public.doctor_availability_slots from anon, authenticated;
grant select, insert, delete on public.doctor_availability_slots to authenticated;
grant usage, select on sequence public.doctor_availability_slots_id_seq to authenticated;

grant update (phone, bio) on public.doctors to authenticated;
grant update (prescription_items) on public.appointments to authenticated;
grant update (diagnosis, prescription_items, follow_up_at)
  on public.queue to authenticated;

create function public.get_own_doctor_profile()
returns table (
  id bigint,
  user_id uuid,
  first_name text,
  last_name text,
  specialization text,
  phone text,
  email text,
  bio text,
  is_active boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select d.id, d.user_id, d.first_name, d.last_name, d.specialization,
    d.phone, d.email, d.bio, d.is_active
  from public.doctors d
  join public.profiles p on p.user_id = d.user_id
  where d.user_id = (select auth.uid())
    and p.role = 'doctor';
$$;
revoke all on function public.get_own_doctor_profile() from public, anon;
grant execute on function public.get_own_doctor_profile() to authenticated;

create function private.is_open_doctor_slot(target_slot_id bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.doctor_availability_slots s
    join public.doctors d on d.id = s.doctor_id
    where s.id = target_slot_id
      and s.starts_at > timezone('utc', now())
      and d.is_active
      and not exists (
        select 1
        from public.appointments a
        where a.availability_slot_id = s.id
          and a.status not in ('cancelled', 'no_show')
      )
  );
$$;
revoke all on function private.is_open_doctor_slot(bigint) from public, anon;
grant execute on function private.is_open_doctor_slot(bigint) to authenticated;

create function private.prevent_doctor_slot_overlap()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is not null
    and private.is_assigned_doctor(new.doctor_id) is not true then
    raise exception 'Doctors can only publish their own availability';
  end if;

  perform pg_advisory_xact_lock(new.doctor_id);

  if new.starts_at <= timezone('utc', now()) then
    raise exception 'Availability must be in the future';
  end if;

  if not exists (
    select 1 from public.doctors d
    where d.id = new.doctor_id and d.is_active
  ) then
    raise exception 'Availability requires an active doctor';
  end if;

  if exists (
    select 1
    from public.doctor_availability_slots s
    where s.doctor_id = new.doctor_id
      and s.id is distinct from new.id
      and tstzrange(s.starts_at, s.ends_at, '[)')
        && tstzrange(new.starts_at, new.ends_at, '[)')
  ) or exists (
    select 1
    from public.appointments a
    where a.doctor_id = new.doctor_id
      and a.status not in ('cancelled', 'no_show')
      and tstzrange(a.starts_at, coalesce(a.ends_at, a.starts_at + interval '30 minutes'), '[)')
        && tstzrange(new.starts_at, new.ends_at, '[)')
  ) then
    raise exception 'This availability overlaps another doctor slot';
  end if;

  return new;
end;
$$;
revoke all on function private.prevent_doctor_slot_overlap() from public, anon, authenticated;

create trigger prevent_doctor_slot_overlap
before insert or update on public.doctor_availability_slots
for each row execute function private.prevent_doctor_slot_overlap();

create policy "Doctors manage their own future availability"
on public.doctor_availability_slots for insert to authenticated
with check (
  private.is_assigned_doctor(doctor_id)
  and starts_at > timezone('utc', now())
);

create policy "Doctors and patients read permitted availability"
on public.doctor_availability_slots for select to authenticated
using (
  private.is_assigned_doctor(doctor_id)
  or private.is_receptionist()
  or private.is_clinic_admin()
  or private.is_open_doctor_slot(id)
);

create policy "Doctors remove their unbooked availability"
on public.doctor_availability_slots for delete to authenticated
using (
  private.is_assigned_doctor(doctor_id)
  and private.is_open_doctor_slot(id)
);

create policy "Doctors update their own profile details"
on public.doctors for update to authenticated
using (user_id = (select auth.uid()) and private.is_assigned_doctor(id))
with check (user_id = (select auth.uid()) and private.is_assigned_doctor(id));

drop policy "Patients and clinic staff book appointments" on public.appointments;
create policy "Patients and clinic staff book appointments"
on public.appointments for insert to authenticated
with check (
  (
    status = 'scheduled'
    and fee_amount = 15000
    and diagnosis is null
    and prescription is null
    and follow_up_at is null
    and prescription_items = '[]'::jsonb
    and availability_slot_id is not null
    and exists (
      select 1
      from public.doctor_availability_slots s
      where s.id = availability_slot_id
        and s.doctor_id = doctor_id
        and s.starts_at = starts_at
        and s.ends_at = ends_at
        and s.clinic_name = clinic_name
        and private.is_open_doctor_slot(s.id)
    )
    and exists (
      select 1 from public.patients p
      where p.id = patient_id and p.user_id = (select auth.uid())
    )
  )
  or private.is_receptionist()
  or private.is_clinic_admin()
);

drop policy "Users update only permitted appointments" on public.appointments;
create policy "Users update only permitted appointments"
on public.appointments for update to authenticated
using (
  private.is_receptionist()
  or private.is_clinic_admin()
  or private.is_assigned_doctor(doctor_id)
  or (
    status in ('scheduled', 'confirmed')
    and exists (
      select 1 from public.patients p
      where p.id = patient_id and p.user_id = (select auth.uid())
    )
  )
)
with check (
  private.is_receptionist()
  or private.is_clinic_admin()
  or private.is_assigned_doctor(doctor_id)
  or (
    status in ('scheduled', 'cancelled')
    and starts_at > timezone('utc', now())
    and notes is null
    and diagnosis is null
    and prescription is null
    and prescription_items = '[]'::jsonb
    and exists (
      select 1 from public.patients p
      where p.id = patient_id and p.user_id = (select auth.uid())
    )
    and exists (
      select 1 from public.doctors d
      where d.id = doctor_id and d.is_active
    )
    and (
      status = 'cancelled'
      or (
        availability_slot_id is not null
        and exists (
          select 1
          from public.doctor_availability_slots s
          where s.id = availability_slot_id
            and s.doctor_id = doctor_id
            and s.starts_at = starts_at
            and s.ends_at = ends_at
            and s.clinic_name = clinic_name
            and private.is_open_doctor_slot(s.id)
        )
      )
    )
  )
);

create function private.guard_doctor_appointment_changes()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if private.is_assigned_doctor(old.doctor_id) is not true then
    return new;
  end if;

  if new.doctor_id is distinct from old.doctor_id
    or new.starts_at is distinct from old.starts_at
    or new.ends_at is distinct from old.ends_at
    or new.clinic_name is distinct from old.clinic_name
    or new.availability_slot_id is distinct from old.availability_slot_id then
    raise exception 'Doctors cannot change an appointment booking';
  end if;

  if new.status is distinct from old.status then
    if old.status in ('scheduled', 'confirmed')
      and new.status = 'cancelled'
      and old.starts_at > timezone('utc', now()) then
      return new;
    elsif old.status in ('scheduled', 'confirmed', 'checked_in')
      and new.status = 'no_show'
      and old.starts_at <= timezone('utc', now()) then
      return new;
    elsif (
      old.status = 'checked_in'
      or (
        old.status in ('scheduled', 'confirmed')
        and old.starts_at <= timezone('utc', now())
      )
    ) and new.status = 'in_progress' then
      return new;
    elsif old.status = 'in_progress'
      and new.status = 'completed'
      and nullif(btrim(new.diagnosis), '') is not null then
      return new;
    elsif old.status = 'completed' and new.status = 'discharged' then
      return new;
    end if;
    raise exception 'This appointment cannot be changed to that status';
  end if;

  return new;
end;
$$;
revoke all on function private.guard_doctor_appointment_changes() from public, anon, authenticated;

create trigger guard_doctor_appointment_changes
before update on public.appointments
for each row execute function private.guard_doctor_appointment_changes();

create function private.guard_doctor_queue_changes()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if private.is_assigned_doctor(old.doctor_id)
    and (
      old.diagnosis is distinct from new.diagnosis
      or old.prescription_items is distinct from new.prescription_items
      or old.follow_up_at is distinct from new.follow_up_at
    )
    and (old.status <> 'in_service' or new.status <> 'completed') then
    raise exception 'Queue consultation details can only be saved when completing an active visit';
  end if;

  if private.is_assigned_doctor(old.doctor_id)
    and new.status is distinct from old.status
    and not (
      (old.status = 'waiting' and new.status = 'called')
      or (old.status in ('waiting', 'called') and new.status = 'cancelled')
      or (old.status = 'called' and new.status = 'in_service')
      or (old.status = 'in_service' and new.status = 'completed')
      or (
        old.status in ('waiting', 'called')
        and new.status = 'completed'
        and exists (
          select 1 from public.appointments a
          where a.id = old.appointment_id
            and a.status = 'completed'
        )
      )
      or (old.status = 'completed' and new.status = 'discharged')
    ) then
    raise exception 'This queue entry cannot be changed to that status';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_doctor_queue_changes() from public, anon, authenticated;

create trigger guard_doctor_queue_changes
before update on public.queue
for each row execute function private.guard_doctor_queue_changes();

create function public.doctor_call_queue(target_queue_id bigint)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update public.queue
  set status = 'called',
      called_at = timezone('utc', now()),
      updated_at = timezone('utc', now())
  where id = target_queue_id
    and status = 'waiting'
    and private.is_assigned_doctor(doctor_id);

  if not found then
    raise exception 'This patient is no longer waiting in your queue';
  end if;

  return true;
end;
$$;
revoke all on function public.doctor_call_queue(bigint) from public, anon;
grant execute on function public.doctor_call_queue(bigint) to authenticated;

create function public.doctor_update_visit_status(
  target_appointment_id bigint,
  next_status text
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current_status text;
  appointment_starts_at timestamptz;
  target_doctor_id bigint;
begin
  select a.status, a.starts_at, a.doctor_id
  into current_status, appointment_starts_at, target_doctor_id
  from public.appointments a
  where a.id = target_appointment_id;

  if not found or private.is_assigned_doctor(target_doctor_id) is not true then
    raise exception 'You are not assigned to this appointment';
  end if;

  if next_status = 'cancelled'
    and current_status in ('scheduled', 'confirmed')
    and appointment_starts_at > timezone('utc', now()) then
    update public.appointments
    set status = 'cancelled', updated_at = timezone('utc', now())
    where id = target_appointment_id;
    update public.queue
    set status = 'cancelled', completed_at = timezone('utc', now()),
        updated_at = timezone('utc', now())
    where appointment_id = target_appointment_id
      and status in ('waiting', 'called');
  elsif next_status = 'no_show'
    and current_status in ('scheduled', 'confirmed', 'checked_in')
    and appointment_starts_at <= timezone('utc', now()) then
    update public.appointments
    set status = 'no_show', updated_at = timezone('utc', now())
    where id = target_appointment_id;
    update public.queue
    set status = 'cancelled', completed_at = timezone('utc', now()),
        updated_at = timezone('utc', now())
    where appointment_id = target_appointment_id
      and status in ('waiting', 'called');
  elsif next_status = 'in_progress'
    and (
      current_status = 'checked_in'
      or (
        current_status in ('scheduled', 'confirmed')
        and appointment_starts_at <= timezone('utc', now())
      )
    ) then
    update public.appointments
    set status = 'in_progress', updated_at = timezone('utc', now())
    where id = target_appointment_id;
    update public.queue
    set status = 'in_service', updated_at = timezone('utc', now())
    where appointment_id = target_appointment_id
      and status in ('waiting', 'called');
  elsif next_status = 'discharged' and current_status = 'completed' then
    update public.appointments
    set status = 'discharged', updated_at = timezone('utc', now())
    where id = target_appointment_id;
  else
    raise exception 'This appointment cannot be changed to that status';
  end if;

  return true;
end;
$$;
revoke all on function public.doctor_update_visit_status(bigint, text) from public, anon;
grant execute on function public.doctor_update_visit_status(bigint, text) to authenticated;

create function public.doctor_update_queue_status(
  target_queue_id bigint,
  next_status text
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  linked_appointment_id bigint;
  linked_appointment_status text;
  current_queue_status text;
begin
  select q.appointment_id, q.status, a.status
  into linked_appointment_id, current_queue_status, linked_appointment_status
  from public.queue q
  left join public.appointments a on a.id = q.appointment_id
  where q.id = target_queue_id
    and private.is_assigned_doctor(q.doctor_id);

  if not found then
    raise exception 'This queue entry is not assigned to you';
  end if;
  if next_status = 'in_service' and current_queue_status = 'called' then
    if linked_appointment_id is not null
      and linked_appointment_status in ('scheduled', 'confirmed')
      and not exists (
        select 1 from public.appointments a
        where a.id = linked_appointment_id
          and a.starts_at <= timezone('utc', now())
      ) then
      raise exception 'This appointment has not started yet';
    end if;
    update public.queue
    set status = 'in_service', updated_at = timezone('utc', now())
    where id = target_queue_id;
    if linked_appointment_id is not null then
      update public.appointments
      set status = 'in_progress', updated_at = timezone('utc', now())
      where id = linked_appointment_id
        and (
          status = 'checked_in'
          or (
            status in ('scheduled', 'confirmed')
            and starts_at <= timezone('utc', now())
          )
        );
    end if;
  elsif next_status = 'completed' and current_queue_status = 'in_service'
    and (linked_appointment_id is null or linked_appointment_status = 'completed') then
    update public.queue
    set status = 'completed',
        completed_at = timezone('utc', now()),
        updated_at = timezone('utc', now())
    where id = target_queue_id;
  elsif next_status = 'discharged' and current_queue_status = 'completed'
    and linked_appointment_id is null then
    update public.queue
    set status = 'discharged', updated_at = timezone('utc', now())
    where id = target_queue_id;
  else
    raise exception 'This queue entry cannot be changed to that status';
  end if;

  return true;
end;
$$;
revoke all on function public.doctor_update_queue_status(bigint, text) from public, anon;
grant execute on function public.doctor_update_queue_status(bigint, text) to authenticated;

create function public.save_queue_consultation(
  target_queue_id bigint,
  diagnosis_text text,
  prescription_items_json jsonb,
  follow_up_timestamp timestamptz
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if jsonb_typeof(prescription_items_json) is distinct from 'array' then
    raise exception 'Prescription items must be a list';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(prescription_items_json) as item(value)
    where jsonb_typeof(item.value) <> 'object'
      or nullif(btrim(item.value ->> 'name'), '') is null
      or nullif(btrim(item.value ->> 'dose'), '') is null
      or nullif(btrim(item.value ->> 'route'), '') is null
      or nullif(btrim(item.value ->> 'frequency'), '') is null
      or nullif(btrim(item.value ->> 'duration'), '') is null
  ) then
    raise exception 'Each medicine needs a name, dose, route, frequency, and duration';
  end if;

  update public.queue
  set diagnosis = nullif(btrim(diagnosis_text), ''),
      prescription_items = prescription_items_json,
      follow_up_at = follow_up_timestamp,
      status = 'completed',
      completed_at = timezone('utc', now()),
      updated_at = timezone('utc', now())
  where id = target_queue_id
    and status = 'in_service'
    and private.is_assigned_doctor(doctor_id);

  if not found then
    raise exception 'Start this assigned queue visit before recording its consultation';
  end if;

  return true;
end;
$$;
revoke all on function public.save_queue_consultation(bigint, text, jsonb, timestamptz) from public, anon;
grant execute on function public.save_queue_consultation(bigint, text, jsonb, timestamptz) to authenticated;

drop function public.save_consultation(bigint, text, text, timestamptz);
create or replace function public.save_consultation(
  target_appointment_id bigint,
  diagnosis_text text,
  prescription_text text,
  follow_up_timestamp timestamptz,
  prescription_items_json jsonb
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  assigned_doctor_id bigint;
  visit_status text;
  formatted_prescription text;
begin
  if jsonb_typeof(prescription_items_json) is distinct from 'array' then
    raise exception 'Prescription items must be a list';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(prescription_items_json) as item(value)
    where jsonb_typeof(item.value) <> 'object'
      or nullif(btrim(item.value ->> 'name'), '') is null
      or nullif(btrim(item.value ->> 'dose'), '') is null
      or nullif(btrim(item.value ->> 'route'), '') is null
      or nullif(btrim(item.value ->> 'frequency'), '') is null
      or nullif(btrim(item.value ->> 'duration'), '') is null
  ) then
    raise exception 'Each medicine needs a name, dose, route, frequency, and duration';
  end if;

  select a.doctor_id, a.status
  into assigned_doctor_id, visit_status
  from public.appointments a
  where a.id = target_appointment_id;

  if not found or private.is_assigned_doctor(assigned_doctor_id) is not true then
    raise exception 'You are not assigned to this appointment';
  end if;
  if visit_status <> 'in_progress' then
    raise exception 'Start the consultation before saving it';
  end if;

  select string_agg(
    concat_ws(' · ', value ->> 'name', value ->> 'dose', value ->> 'route',
      value ->> 'frequency', value ->> 'duration',
      nullif(btrim(value ->> 'instructions'), '')),
    E'\n'
  )
  into formatted_prescription
  from jsonb_array_elements(prescription_items_json);

  update public.appointments
  set diagnosis = nullif(btrim(diagnosis_text), ''),
      prescription = coalesce(nullif(formatted_prescription, ''), nullif(btrim(prescription_text), '')),
      prescription_items = prescription_items_json,
      follow_up_at = follow_up_timestamp,
      status = 'completed',
      updated_at = timezone('utc', now())
  where id = target_appointment_id;

  update public.queue
  set status = 'completed',
      completed_at = timezone('utc', now()),
      updated_at = timezone('utc', now())
  where appointment_id = target_appointment_id
    and status in ('called', 'in_service', 'waiting');

  return true;
end;
$$;
revoke all on function public.save_consultation(bigint, text, text, timestamptz, jsonb) from public, anon;
grant execute on function public.save_consultation(bigint, text, text, timestamptz, jsonb) to authenticated;

create or replace function private.protect_clinical_fields()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (
    old.diagnosis is distinct from new.diagnosis
    or old.prescription is distinct from new.prescription
    or old.prescription_items is distinct from new.prescription_items
    or old.follow_up_at is distinct from new.follow_up_at
  ) and private.is_assigned_doctor(old.doctor_id) is not true then
    raise exception 'Only the assigned doctor can change consultation details';
  end if;

  return new;
end;
$$;