-- Shalom PG: balances, rent history, one-time charges, deposit settlement and the bed map.
-- Paste into Supabase → SQL Editor → Run, once, just before the matching version of the app goes live.
-- It runs as one transaction: if anything fails, nothing is changed. No existing record is deleted.
begin;

-- ---------- 1. part payments ----------
-- A month can now have several payments. `waived` is money the owner chose not to collect.
alter table public.payments
  add column waived int not null default 0,
  add constraint payments_waived_range check (waived between 0 and 100000000);
-- Until now any payment closed its whole month. Keep those months closed, but record the shortfall
-- so it can be seen (Residents → Short payments) and put back on the dues if it is really owed.
update public.payments p
   set waived = greatest(0, t.rent + case when t.maintenance_monthly then t.maintenance else 0 end - p.amount)
  from public.tenants t
 where t.id = p.tenant_id;
alter table public.payments drop constraint payments_tenant_id_period_key;
create index payments_tenant_period on public.payments (tenant_id, period);

-- ---------- 2. rent history, leaving date, settlement ----------
alter table public.tenants
  add column rates jsonb not null default '[]' check (jsonb_typeof(rates) = 'array' and pg_column_size(rates) < 8000),
  add column leaving_on date,
  add column settled_on date,
  add column settlement jsonb check (settlement is null or (jsonb_typeof(settlement) = 'object' and pg_column_size(settlement) < 4000));
-- People who left before today are treated as settled, so no old dues appear for them.
update public.tenants set settled_on = coalesce(moved_out_on, current_date) where not active;

-- ---------- 3. one-time charges ----------
create table public.charges (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants on delete cascade,
  owner_id uuid not null references public.owners on delete cascade,
  label text not null check (char_length(label) between 1 and 80),
  amount int not null check (amount between 1 and 10000000),
  due_on date not null default current_date,
  created_at timestamptz not null default now()
);
create index on public.charges (tenant_id);
create index on public.charges (owner_id);

-- ---------- 4. rooms and beds ----------
create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.owners on delete cascade,
  house_id uuid not null references public.houses on delete cascade,
  name text not null check (char_length(name) between 1 and 30),
  beds int not null default 1 check (beds between 1 and 30),
  created_at timestamptz not null default now(),
  unique (id, house_id)
);
create unique index rooms_name_per_house on public.rooms (house_id, lower(replace(name, ' ', '')));
create index on public.rooms (owner_id);

alter table public.tenants
  add column room_id uuid,
  add column bed int check (bed between 1 and 30),
  add constraint tenants_room_and_bed check (room_id is null or bed is not null),
  -- The room must be in the same house as the resident.
  add constraint tenants_room_fk foreign key (room_id, house_id) references public.rooms (id, house_id) on delete set null (room_id);
-- Two people can never be given the same bed, even from two phones at once.
create unique index tenants_one_per_bed on public.tenants (room_id, bed) where active;

-- ---------- 5. who can see it: the same rule as everything else, only the owner ----------
alter table public.charges enable row level security;
alter table public.rooms enable row level security;
create policy "owner: charges" on public.charges for all using (owner_id = auth.uid())
  with check (owner_id = auth.uid() and tenant_id in (select id from public.tenants where owner_id = auth.uid()));
create policy "owner: rooms" on public.rooms for all using (owner_id = auth.uid())
  with check (owner_id = auth.uid() and house_id in (select id from public.houses where owner_id = auth.uid()));
revoke all on public.charges, public.rooms from anon;
grant select, insert, update, delete on public.charges, public.rooms to authenticated;
revoke truncate, trigger, references on public.charges, public.rooms from authenticated;

commit;
