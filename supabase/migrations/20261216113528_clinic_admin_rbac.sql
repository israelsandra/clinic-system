alter table public.profiles drop constraint profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('patient', 'doctor', 'receptionist', 'clinic_admin'));

create function private.is_clinic_admin()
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
      and p.role = 'clinic_admin'
  );
$$;
revoke all on function private.is_clinic_admin() from public, anon;
grant execute on function private.is_clinic_admin() to authenticated;

create or replace function private.can_access_patient(target_patient_id bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    private.is_receptionist()
    or private.is_clinic_admin()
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

create function private.prevent_last_clinic_admin_removal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.role = 'clinic_admin'
    and (tg_op = 'DELETE' or new.role <> 'clinic_admin') then
    perform pg_advisory_xact_lock(hashtext('private.prevent_last_clinic_admin_removal'));
    if (select count(*) from public.profiles where role = 'clinic_admin') <= 1 then
      raise exception 'The last clinic admin cannot be removed'
        using errcode = '23514';
    end if;
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;
revoke all on function private.prevent_last_clinic_admin_removal() from public, anon, authenticated;

create trigger prevent_last_clinic_admin_removal
before update of role or delete on public.profiles
for each row execute function private.prevent_last_clinic_admin_removal();

drop policy "Patients and reception create patient records" on public.patients;
create policy "Patients and clinic staff create patient records"
on public.patients for insert to authenticated
with check (
  user_id = (select auth.uid())
  or private.is_receptionist()
  or private.is_clinic_admin()
);

drop policy "Patients and reception update patient records" on public.patients;
create policy "Patients and clinic staff update patient records"
on public.patients for update to authenticated
using (
  user_id = (select auth.uid())
  or private.is_receptionist()
  or private.is_clinic_admin()
)
with check (
  user_id = (select auth.uid())
  or private.is_receptionist()
  or private.is_clinic_admin()
);

drop policy "Authenticated users read active doctors and doctors read themselves" on public.doctors;
create policy "Authenticated users read doctor directory and staff read all doctors"
on public.doctors for select to authenticated
using (
  is_active
  or user_id = (select auth.uid())
  or private.is_receptionist()
  or private.is_clinic_admin()
);

drop policy "Patients read their appointments and staff read assigned appointments" on public.appointments;
create policy "Patients and staff read permitted appointments"
on public.appointments for select to authenticated
using (
  exists (
    select 1 from public.patients p
    where p.id = patient_id and p.user_id = (select auth.uid())
  )
  or private.is_receptionist()
  or private.is_clinic_admin()
  or private.is_assigned_doctor(doctor_id)
);

drop policy "Patients book appointments for themselves and reception can book" on public.appointments;
create policy "Patients and clinic staff book appointments"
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

drop policy "Patients and staff read permitted queue entries" on public.queue;
create policy "Patients and staff read permitted queue entries"
on public.queue for select to authenticated
using (
  exists (
    select 1 from public.patients p
    where p.id = patient_id and p.user_id = (select auth.uid())
  )
  or private.is_receptionist()
  or private.is_clinic_admin()
  or private.is_assigned_doctor(doctor_id)
);

drop policy "Reception manages queue entries" on public.queue;
create policy "Reception and clinic admins manage queue entries"
on public.queue for insert to authenticated
with check (private.is_receptionist() or private.is_clinic_admin());

drop policy "Reception and assigned doctors update queue entries" on public.queue;
create policy "Staff update permitted queue entries"
on public.queue for update to authenticated
using (
  private.is_receptionist()
  or private.is_clinic_admin()
  or private.is_assigned_doctor(doctor_id)
)
with check (
  private.is_receptionist()
  or private.is_clinic_admin()
  or private.is_assigned_doctor(doctor_id)
);

drop policy "Patients and reception read permitted payments" on public.payments;
create policy "Patients and staff read permitted payments"
on public.payments for select to authenticated
using (
  exists (
    select 1 from public.patients p
    where p.id = patient_id and p.user_id = (select auth.uid())
  )
  or private.is_receptionist()
  or private.is_clinic_admin()
);

drop policy "Patients create pay at clinic records and reception records payments" on public.payments;
create policy "Patients and clinic staff create permitted payments"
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
  or private.is_receptionist()
  or private.is_clinic_admin()
);

drop policy "Reception updates payment records" on public.payments;
create policy "Reception and clinic admins update payments"
on public.payments for update to authenticated
using (private.is_receptionist() or private.is_clinic_admin())
with check (private.is_receptionist() or private.is_clinic_admin());