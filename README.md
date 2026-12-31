# CareFlow Clinic

CareFlow is a mobile-friendly clinic management app built with React, Tailwind CSS, and Supabase. Patient and staff actions use Supabase Auth and the clinic database; row-level security limits access to records by patient ownership and staff role.

## Run locally

1. Install dependencies with `npm install`.
2. Set the following in `.env.local`:

   ```text
   VITE_SUPABASE_URL=https://your-project-ref.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=your-publishable-key
   ```

3. Link the Supabase project and apply the schema migrations:

   ```powershell
   npx supabase login
   npx supabase link --project-ref your-project-ref
   npx supabase db push --remote
   ```

4. Start the frontend with `npm run dev`.

Never put a Supabase `service_role` or secret key in this frontend.

## Clinic administrator and staff accounts

After the migrations are applied, create the first clinic administrator from the Supabase SQL Editor. Replace the email with the address of an existing Supabase Auth user:

```sql
insert into public.profiles (user_id, role)
select id, 'clinic_admin'
from auth.users
where lower(email) = lower('admin@example.com')
on conflict (user_id) do update
set role = excluded.role;
```

Deploy the authenticated staff-management function:

```powershell
npx supabase functions deploy manage-staff
```

Keep JWT verification enabled. Then sign in with the administrator account, open **Clinic admin**, and invite or assign patient, doctor, receptionist, and additional clinic-admin roles. Doctor accounts require a specialization. Invitations open the app's `/accept-invite` page, where users choose their own password and then return to sign in. On their first sign-in, doctors complete onboarding with their name and optional phone and biography; their invited email and specialty are read-only. After submission, they continue to the doctor dashboard. Role assignment and Auth user administration run in the Edge Function and never expose the service key to the browser. The database prevents removal of the last clinic administrator.

The clinic account list reads from Supabase Auth and shows users without a `profiles` row as `unassigned`, so clearing application tables or role assignments alone does not remove Auth accounts. Use the list's refresh button after making changes in the Supabase Dashboard.

Doctors have a separate workspace with their appointment calendar, assigned clinic queue, patient and visit details, consultation documentation, structured prescriptions, follow-up tracking, profile contact/bio editing, and date-specific 30-minute availability. Patients can book or reschedule only into an open slot published by that doctor. The doctor dashboard also supports calling queue patients, starting booked and walk-in visits, cancelling future appointments, recording no-shows, completing consultations, and separately marking a completed visit as discharged. After one-time onboarding, doctors can edit only their phone and biography; email and specialization remain clinic-admin managed.

After adding migrations, deploy them to the linked Supabase project with `npx supabase db push --remote`. Review the migration list before applying it to production. New patient bookings use doctor-published availability slots; existing appointments remain intact.

In Supabase **Authentication → URL Configuration**, set the Site URL to the deployed frontend and allow the deployed app's `/accept-invite` and `/reset-password` URLs, plus `http://localhost:5173`, `http://127.0.0.1:5173`, and both local `/reset-password` URLs for development. Staff invitations initiated from a deployed app use its HTTPS origin; invitations initiated locally fall back to the configured Site URL. Users can request a password reset from the sign-in page and set a new password on `/reset-password`.

Patients can register from the sign-in page. New patient accounts receive a patient profile; patients can book, view, reschedule, and cancel eligible future appointments from their dashboard.

## Connected workflows

- Patient sign-up/sign-in, doctor directory, appointment booking, and pay-at-clinic payment records.
- Reception appointment list, walk-in/emergency registration, check-in, and live queue refresh.
- Doctor-assigned appointments and consultation/prescription save.
- Reception payment list, settlement status, and printable receipts.

Scheduled doctor availability, daily capacity limits, the 15-minute auto-release rule, and Paystack checkout are not enabled yet. Online payment should only be enabled with a server-side payment verification flow.
