-- Grannjobb: databas, behörigheter och säkerhet för Supabase.
-- Kör hela filen en gång i Supabase: SQL Editor > New query > klistra in > Run.
-- Filen går att köra igen utan att data försvinner.

-- =========================================================
-- 1. Tabeller
-- =========================================================

-- Profil för varje registrerad användare. Skapas automatiskt vid registrering.
create table if not exists public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 60),
  birth_year  int  not null check (birth_year between 1900 and 2100),
  is_admin    boolean not null default false,
  created_at  timestamptz not null default now()
);

-- Swishnummer för utbetalningar. Bara personen själv och admin kan läsa.
create table if not exists public.payout_details (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  swish       text not null check (swish ~ '^07[0-9]{8}$'),
  updated_at  timestamptz not null default now()
);

-- Jobben.
create table if not exists public.jobs (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (char_length(title) between 1 and 80),
  category    text not null check (category in ('Snöskottning','Gräsklippning','Lövkrattning','Hundpromenad','Handla åt någon','Städning','Läxhjälp','Övrigt')),
  price       int  not null check (price between 20 and 5000),
  fee         int  not null default 0,
  worker_pay  int  not null default 0,
  area        text not null check (char_length(area) between 1 and 40),
  job_date    date not null,
  min_age     int  not null default 15 check (min_age in (13,15,16,18)),
  duration    text not null default '1 timme' check (duration in ('30 min','1 timme','2 timmar','Halv dag')),
  description text not null default '' check (char_length(description) <= 500),
  status      text not null default 'open' check (status in ('open','taken','done','paid','settled')),
  created_by  uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  taken_by    uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  taken_at    timestamptz,
  done_at     timestamptz,
  paid_at     timestamptz,
  settled_at  timestamptz
);
create index if not exists jobs_status_idx on public.jobs(status);
create index if not exists jobs_created_by_idx on public.jobs(created_by);
create index if not exists jobs_taken_by_idx on public.jobs(taken_by);

-- =========================================================
-- 2. Hjälpfunktioner
-- =========================================================

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from public.profiles where id = auth.uid()), false);
$$;

-- Servicavgiften (10 %) räknas alltid ut i databasen, aldrig i webbläsaren.
create or replace function public.jobs_set_fee() returns trigger
language plpgsql as $$
begin
  new.fee := round(new.price * 0.10);
  new.worker_pay := new.price - new.fee;
  return new;
end $$;
drop trigger if exists jobs_set_fee on public.jobs;
create trigger jobs_set_fee before insert or update of price on public.jobs
  for each row execute function public.jobs_set_fee();

-- Nya jobb börjar alltid som lediga och ägs av den som skapar dem.
create or replace function public.jobs_insert_defaults() returns trigger
language plpgsql as $$
begin
  new.created_by := auth.uid();
  new.status := 'open';
  new.taken_by := null;
  new.taken_at := null; new.done_at := null; new.paid_at := null; new.settled_at := null;
  new.created_at := now();
  return new;
end $$;
drop trigger if exists jobs_insert_defaults on public.jobs;
create trigger jobs_insert_defaults before insert on public.jobs
  for each row execute function public.jobs_insert_defaults();

-- Skapa profil när någon registrerar sig (namn och födelseår från registreringen).
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, name, birth_year)
  values (
    new.id,
    left(coalesce(nullif(trim(new.raw_user_meta_data->>'name'), ''), 'Granne'), 60),
    coalesce((new.raw_user_meta_data->>'birth_year')::int, 2000)
  );
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Namn på andra användare (bara namnet, inte födelseår eller annat).
create or replace function public.profile_names(ids uuid[])
returns table (id uuid, name text)
language sql stable security definer set search_path = public as $$
  select p.id, p.name from public.profiles p
  where p.id = any(ids) and auth.uid() is not null;
$$;

-- =========================================================
-- 3. Statusändringar. Bara dessa funktioner får ändra ett jobb.
-- =========================================================

create or replace function public.take_job(job uuid) returns void
language plpgsql security definer set search_path = public as $$
declare j public.jobs; age int;
begin
  if auth.uid() is null then raise exception 'Du måste vara inloggad.'; end if;
  select * into j from public.jobs where id = job for update;
  if not found then raise exception 'Jobbet finns inte.'; end if;
  if j.status <> 'open' then raise exception 'Någon hann före dig. Jobbet är redan bokat.'; end if;
  if j.created_by = auth.uid() then raise exception 'Du kan inte ta ditt eget jobb.'; end if;
  select extract(year from now())::int - birth_year into age from public.profiles where id = auth.uid();
  if age < j.min_age then raise exception 'Jobbet kräver att du är minst % år.', j.min_age; end if;
  if not exists (select 1 from public.payout_details where user_id = auth.uid()) then
    raise exception 'Lägg in ditt Swishnummer innan du tar ett jobb.';
  end if;
  update public.jobs set status = 'taken', taken_by = auth.uid(), taken_at = now() where id = job;
end $$;

create or replace function public.cancel_job(job uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.jobs set status = 'open', taken_by = null, taken_at = null
  where id = job and status = 'taken' and taken_by = auth.uid();
  if not found then raise exception 'Jobbet kan inte avbokas.'; end if;
end $$;

create or replace function public.mark_done(job uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.jobs set status = 'done', done_at = now()
  where id = job and status = 'taken' and taken_by = auth.uid();
  if not found then raise exception 'Jobbet kan inte markeras som klart.'; end if;
end $$;

-- Kunden har Swishat hela beloppet till Grannjobb.
create or replace function public.mark_paid(job uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.jobs set status = 'paid', paid_at = now()
  where id = job and status = 'done' and created_by = auth.uid();
  if not found then raise exception 'Jobbet kan inte markeras som betalt.'; end if;
end $$;

-- Admin har betalat ut till den som gjort jobbet.
create or replace function public.mark_settled(job uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Bara admin kan markera utbetalningar.'; end if;
  update public.jobs set status = 'settled', settled_at = now()
  where id = job and status = 'paid';
  if not found then raise exception 'Jobbet kan inte markeras som utbetalt.'; end if;
end $$;

-- Utbetalningslista för admin, med Swishnummer.
create or replace function public.admin_payouts()
returns table (job_id uuid, title text, worker_id uuid, worker_name text, swish text, worker_pay int, fee int, status text, paid_at timestamptz, settled_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Bara admin.'; end if;
  return query
    select j.id, j.title, j.taken_by, p.name, d.swish, j.worker_pay, j.fee, j.status, j.paid_at, j.settled_at
    from public.jobs j
    left join public.profiles p on p.id = j.taken_by
    left join public.payout_details d on d.user_id = j.taken_by
    where j.status in ('paid','settled')
    order by j.paid_at desc nulls last;
end $$;

-- =========================================================
-- 4. Row Level Security (behörigheter)
-- =========================================================

alter table public.profiles       enable row level security;
alter table public.payout_details enable row level security;
alter table public.jobs           enable row level security;

-- Profiler: man ser och ändrar bara sin egen. Admin ser alla.
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_admin());
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());
-- Ingen får göra sig själv till admin eller ändra födelseår i efterhand.
revoke update on public.profiles from authenticated, anon;
grant update (name) on public.profiles to authenticated;

-- Swishnummer: bara personen själv (och admin via admin_payouts).
drop policy if exists payout_select on public.payout_details;
create policy payout_select on public.payout_details for select to authenticated
  using (user_id = auth.uid());
drop policy if exists payout_insert on public.payout_details;
create policy payout_insert on public.payout_details for insert to authenticated
  with check (user_id = auth.uid());
drop policy if exists payout_update on public.payout_details;
create policy payout_update on public.payout_details for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Jobb: inloggade ser lediga jobb. Övriga jobb ser bara beställaren, utföraren och admin.
drop policy if exists jobs_select on public.jobs;
create policy jobs_select on public.jobs for select to authenticated
  using (status = 'open' or created_by = auth.uid() or taken_by = auth.uid() or public.is_admin());
drop policy if exists jobs_insert on public.jobs;
create policy jobs_insert on public.jobs for insert to authenticated
  with check (created_by = auth.uid());
-- Bara lediga egna jobb kan tas bort. Uppdateringar sker bara via funktionerna ovan.
drop policy if exists jobs_delete on public.jobs;
create policy jobs_delete on public.jobs for delete to authenticated
  using (created_by = auth.uid() and status = 'open');
revoke update on public.jobs from authenticated, anon;

-- Utloggade besökare får ingenting.
revoke all on public.profiles, public.payout_details, public.jobs from anon;

-- Funktionerna får bara anropas av inloggade.
revoke execute on function public.take_job(uuid), public.cancel_job(uuid), public.mark_done(uuid),
  public.mark_paid(uuid), public.mark_settled(uuid), public.admin_payouts(), public.profile_names(uuid[])
  from public, anon;
grant execute on function public.take_job(uuid), public.cancel_job(uuid), public.mark_done(uuid),
  public.mark_paid(uuid), public.mark_settled(uuid), public.admin_payouts(), public.profile_names(uuid[])
  to authenticated;

-- =========================================================
-- 5. Realtid: jobblistan uppdateras direkt för alla
-- =========================================================
do $$ begin
  alter publication supabase_realtime add table public.jobs;
exception when duplicate_object then null; end $$;

-- =========================================================
-- 6. Gör dig själv till admin (kör EFTER att du registrerat dig på sidan)
-- =========================================================
-- update public.profiles set is_admin = true
-- where id = (select id from auth.users where email = 'DIN-EPOST@exempel.se');
