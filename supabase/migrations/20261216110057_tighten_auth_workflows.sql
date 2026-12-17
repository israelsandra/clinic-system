revoke execute on function public.rls_auto_enable() from public, anon, authenticated;

create or replace function private.can_access_patient(target_patient_id bigint)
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
    )
    or exists (
      select 1
      from public.profiles p
      join public.doctors d on d.user_id = p.user_id
      join public.queue q on q.doctor_id = d.id
      where p.user_id = (select auth.uid())
        and p.role = 'doctor'
        and q.patient_id = target_patient_id
    );
$$;
revoke all on function private.can_access_patient(bigint) from public, anon;
grant execute on function private.can_access_patient(bigint) to authenticated;

drop policy "Patients reschedule or cancel their own appointments" on public.appointments;
drop policy "Reception updates appointments" on public.appointments;
drop policy "Doctors update their assigned appointments" on public.appointments;

create policy "Users update only permitted appointments"
on public.appointments for update to authenticated
using (
  private.is_receptionist()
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
  or private.is_assigned_doctor(doctor_id)
  or (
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
  )
);

grant update (diagnosis, prescription, follow_up_at)
  on public.appointments to authenticated;

create or replace function public.save_consultation(
  target_appointment_id bigint,
  diagnosis_text text,
  prescription_text text,
  follow_up_timestamp timestamptz
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  assigned_doctor_id bigint;
begin
  select a.doctor_id
  into assigned_doctor_id
  from public.appointments a
  where a.id = target_appointment_id;

  if private.is_assigned_doctor(assigned_doctor_id) is not true then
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

create function private.protect_clinical_fields()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (
    old.diagnosis is distinct from new.diagnosis
    or old.prescription is distinct from new.prescription
    or old.follow_up_at is distinct from new.follow_up_at
  ) and private.is_assigned_doctor(old.doctor_id) is not true then
    raise exception 'Only the assigned doctor can change consultation details';
  end if;

  return new;
end;
$$;
revoke all on function private.protect_clinical_fields() from public, anon, authenticated;

create trigger protect_clinical_fields
before update on public.appointments
for each row execute function private.protect_clinical_fields();