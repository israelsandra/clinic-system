create table public.patients (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users(id) on delete set null,
  first_name text not null,
  last_name text not null,
  date_of_birth date,
  gender text,
  phone text,
  email text,
  address text,
  emergency_contact_name text,
  emergency_contact_phone text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id),
  unique (email)
);

create table public.doctors (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users(id) on delete set null,
  first_name text not null,
  last_name text not null,
  specialization text,
  license_number text,
  phone text,
  email text,
  is_active boolean not null default true,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id),
  unique (license_number),
  unique (email)
);

create table public.appointments (
  id bigint generated always as identity primary key,
  patient_id bigint not null references public.patients(id) on delete restrict,
  doctor_id bigint not null references public.doctors(id) on delete restrict,
  starts_at timestamptz not null,
  ends_at timestamptz,
  reason text,
  notes text,
  status text not null default 'scheduled'
    check (status in ('scheduled', 'confirmed', 'checked_in', 'in_progress', 'completed', 'cancelled', 'no_show')),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  check (ends_at is null or ends_at > starts_at)
);

create table public.queue (
  id bigint generated always as identity primary key,
  appointment_id bigint unique references public.appointments(id) on delete set null,
  patient_id bigint not null references public.patients(id) on delete restrict,
  doctor_id bigint references public.doctors(id) on delete set null,
  queue_number integer not null,
  service_date date not null default (timezone('utc', now()))::date,
  status text not null default 'waiting'
    check (status in ('waiting', 'called', 'in_service', 'completed', 'cancelled')),
  priority integer not null default 0 check (priority >= 0),
  checked_in_at timestamptz not null default timezone('utc', now()),
  called_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (doctor_id, queue_number, service_date)
);

create table public.payments (
  id bigint generated always as identity primary key,
  appointment_id bigint references public.appointments(id) on delete set null,
  patient_id bigint not null references public.patients(id) on delete restrict,
  amount numeric(12, 2) not null check (amount >= 0),
  currency text not null default 'USD',
  method text,
  status text not null default 'pending'
    check (status in ('pending', 'paid', 'partially_paid', 'refunded', 'failed', 'cancelled')),
  transaction_reference text,
  paid_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (transaction_reference)
);

create index appointments_patient_id_idx on public.appointments (patient_id);
create index appointments_doctor_id_idx on public.appointments (doctor_id);
create index appointments_starts_at_idx on public.appointments (starts_at);
create index appointments_status_idx on public.appointments (status);

create index queue_patient_id_idx on public.queue (patient_id);
create index queue_doctor_id_idx on public.queue (doctor_id);
create index queue_status_idx on public.queue (status);
create index queue_checked_in_at_idx on public.queue (checked_in_at);

create index payments_appointment_id_idx on public.payments (appointment_id);
create index payments_patient_id_idx on public.payments (patient_id);
create index payments_status_idx on public.payments (status);

alter table public.patients enable row level security;
alter table public.doctors enable row level security;
alter table public.appointments enable row level security;
alter table public.queue enable row level security;
alter table public.payments enable row level security;