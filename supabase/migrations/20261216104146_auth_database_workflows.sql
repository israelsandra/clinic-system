create table public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'patient'
    check (role in ('patient', 'receptionist', 'doctor')),
  created_at timestamptz not null default timezone('utc', now())
);

alter table public.appointments
  add column token text,
  add column clinic_name text not null default 'Reddington Clinic',
  add column department text,
  add column fee_amount numeric(12, 2) not null default 15000 check (fee_amount >= 0),
  add column diagnosis text,
  add column prescription text,
  add column follow_up_at timestamptz;

create sequence public.appointment_token_sequence;
update public.appointments
set token = 'APT-' || lpad(nextval('public.appointment_token_sequence')::text, 3, '0')
where token is null;
alter table public.appointments alter column token set not null;
alter table public.appointments alter column token set default
  ('APT-' || lpad(nextval('public.appointment_token_sequence')::text, 3, '0'));
alter table public.appointments add constraint appointments_token_key unique (token);

alter table public.queue
  add column entry_type text not null default 'appointment'
    check (entry_type in ('appointment', 'walk-in', 'emergency'));
create sequence public.queue_number_sequence;
select setval(
  'public.queue_number_sequence',
  greatest(coalesce((select max(queue_number) from public.queue), 0) + 1, 1),
  false
);
alter table public.queue alter column queue_number
  set default nextval('public.queue_number_sequence');

alter table public.payments alter column currency set default 'NGN';

create index profiles_role_idx on public.profiles (role);
create index appointments_department_idx on public.appointments (department);
create index queue_entry_type_service_date_idx on public.queue (entry_type, service_date);

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated;

create function private.is_receptionist()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    where p.user_id = (select auth.uid())
      and p.role = 'receptionist'
  );
$$;
revoke all on function private.is_receptionist() from public, anon;
grant execute on function private.is_receptionist() to authenticated;

create function private.is_assigned_doctor(target_doctor_id bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    join public.doctors d on d.user_id = p.user_id
    where p.user_id = (select auth.uid())
      and p.role = 'doctor'
      and d.id = target_doctor_id
  );
$$;
revoke all on function private.is_assigned_doctor(bigint) from public, anon;
grant execute on function private.is_assigned_doctor(bigint) to authenticated;

create function private.can_access_patient(target_patient_id bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    private.is_receptionist()
    or exists (
      select 1
      from public.profiles p
      join public.doctors d on d.user_id = p.user_id
      join public.appointments a on a.doctor_id = d.id
      where p.user_id = (select auth.uid())
        and p.role = 'doctor'
        and a.patient_id = target_patient_id
    );
$$;
revoke all on function private.can_access_patient(bigint) from public, anon;
grant execute on function private.can_access_patient(bigint) to authenticated;

alter table public.profiles enable row level security;

revoke all on public.profiles, public.patients, public.doctors,
  public.appointments, public.queue, public.payments from anon, authenticated;

grant select, insert on public.profiles to authenticated;
grant select, insert, update on public.patients to authenticated;
grant select (id, first_name, last_name, specialization, is_active)
  on public.doctors to authenticated;
grant select, insert on public.appointments to authenticated;
grant update (status, starts_at, ends_at, doctor_id, updated_at)
  on public.appointments to authenticated;
grant select, insert on public.queue to authenticated;
grant update (status, called_at, completed_at, updated_at)
  on public.queue to authenticated;
grant select, insert, update on public.payments to authenticated;
grant usage, select on sequence public.appointment_token_sequence to authenticated;
grant usage, select on sequence public.queue_number_sequence to authenticated;

create function public.save_consultation(
  target_appointment_id bigint,
  diagnosis_text text,
  prescription_text text,
  follow_up_timestamp timestamptz
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1
    from public.profiles p
    join public.doctors d on d.user_id = p.user_id
    join public.appointments a on a.doctor_id = d.id
    where p.user_id = (select auth.uid())
      and p.role = 'doctor'
      and a.id = target_appointment_id
  ) then
    raise exception 'You are not assigned to this appointment';
  end if;

  update public.appointments
  set diagnosis = diagnosis_text,
      prescription = prescription_text,
      follow_up_at = follow_up_timestamp,
      status = 'completed',
      updated_at = timezone('utc', now())
  where id = target_appointment_id;

  return found;
end;
$$;
revoke all on function public.save_consultation(bigint, text, text, timestamptz) from public, anon;
grant execute on function public.save_consultation(bigint, text, text, timestamptz) to authenticated;

create policy "Users read their own profile"
on public.profiles for select to authenticated
using (user_id = (select auth.uid()));

create policy "Patients create their own patient profile"
on public.profiles for insert to authenticated
with check (user_id = (select auth.uid()) and role = 'patient');

create policy "Patients and clinic staff read permitted patient records"
on public.patients for select to authenticated
using (
  user_id = (select auth.uid())
  or private.can_access_patient(id)
);

create policy "Patients and reception create patient records"
on public.patients for insert to authenticated
with check (
  user_id = (select auth.uid())
  or exists (
    select 1 from public.profiles p
    where p.user_id = (select auth.uid()) and p.role = 'receptionist'
  )
);

create policy "Patients and reception update patient records"
on public.patients for update to authenticated
using (
  user_id = (select auth.uid())
  or exists (
    select 1 from public.profiles p
    where p.user_id = (select auth.uid()) and p.role = 'receptionist'
  )
)
with check (
  user_id = (select auth.uid())
  or exists (
    select 1 from public.profiles p
    where p.user_id = (select auth.uid()) and p.role = 'receptionist'
  )
);

create policy "Authenticated users read active doctors and doctors read themselves"
on public.doctors for select to authenticated
using (
  is_active
  or user_id = (select auth.uid())
  or private.is_receptionist()
);

create policy "Patients read their appointments and staff read assigned appointments"
on public.appointments for select to authenticated
using (
  exists (
    select 1 from public.patients p
    where p.id = patient_id and p.user_id = (select auth.uid())
  )
  or private.is_receptionist()
  or private.is_assigned_doctor(doctor_id)
);

create policy "Patients book appointments for themselves and reception can book"
on public.appointments for insert to authenticated
with check (
  (
    status = 'scheduled'
    and fee_amount = 15000
    and exists (
      select 1 from public.patients p
      where p.id = patient_id and p.user_id = (select auth.uid())
    )
    and exists (
      select 1 from public.doctors d
      where d.id = doctor_id and d.is_active
    )
  )
  or private.is_receptionist()
);

create policy "Patients reschedule or cancel their own appointments"
on public.appointments for update to authenticated
using (
  exists (
    select 1 from public.patients p
    where p.id = patient_id and p.user_id = (select auth.uid())
  )
  and status in ('scheduled', 'confirmed')
)
with check (
  status in ('scheduled', 'cancelled')
  and starts_at > timezone('utc', now())
  and notes is null
  and diagnosis is null
  and prescription is null
  and exists (
    select 1 from public.patients p
    where p.id = patient_id and p.user_id = (select auth.uid())
  )
  and exists (
    select 1 from public.doctors d
    where d.id = doctor_id and d.is_active
  )
);

create policy "Reception updates appointments"
on public.appointments for update to authenticated
using (
  private.is_receptionist()
)
with check (
  private.is_receptionist()
);

create policy "Doctors update their assigned appointments"
on public.appointments for update to authenticated
using (
  private.is_assigned_doctor(doctor_id)
)
with check (
  private.is_assigned_doctor(doctor_id)
);

create policy "Patients and staff read permitted queue entries"
on public.queue for select to authenticated
using (
  exists (
    select 1 from public.patients p
    where p.id = patient_id and p.user_id = (select auth.uid())
  )
  or exists (
    select 1 from public.profiles p
    where p.user_id = (select auth.uid()) and p.role = 'receptionist'
  )
  or private.is_assigned_doctor(doctor_id)
);

create policy "Reception manages queue entries"
on public.queue for insert to authenticated
with check (
  private.is_receptionist()
);

create policy "Reception and assigned doctors update queue entries"
on public.queue for update to authenticated
using (
  private.is_receptionist()
  or private.is_assigned_doctor(doctor_id)
)
with check (
  private.is_receptionist()
  or private.is_assigned_doctor(doctor_id)
);

create policy "Patients and reception read permitted payments"
on public.payments for select to authenticated
using (
  exists (
    select 1 from public.patients p
    where p.id = patient_id and p.user_id = (select auth.uid())
  )
  or private.is_receptionist()
);

create policy "Patients create pay at clinic records and reception records payments"
on public.payments for insert to authenticated
with check (
  (
    status = 'pending'
    and method = 'pay_at_clinic'
    and currency = 'NGN'
    and exists (
      select 1 from public.appointments a
      where a.id = appointment_id
        and a.patient_id = patient_id
        and a.fee_amount = amount
    )
    and exists (
      select 1 from public.patients p
      where p.id = patient_id and p.user_id = (select auth.uid())
    )
  )
  or exists (
    select 1 from public.profiles p
    where p.user_id = (select auth.uid()) and p.role = 'receptionist'
  )
);

create policy "Reception updates payment records"
on public.payments for update to authenticated
using (
  private.is_receptionist()
)
with check (
  private.is_receptionist()
);