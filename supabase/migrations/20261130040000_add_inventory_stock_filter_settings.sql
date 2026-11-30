create table if not exists public.inventory_stock_filter_settings (
  id integer primary key check (id=1),
  stock_view text not null default 'overview' check (stock_view in ('overview','return-hold')),
  status text not null default 'all' check (status in ('all','normal','out','negative')),
  usage text not null default 'active' check (usage in ('all','active','inactive')),
  date_mode text not null default 'today' check (date_mode in ('today','custom')),
  updated_at timestamptz not null default now()
);
insert into public.inventory_stock_filter_settings(id) values(1) on conflict(id) do nothing;
alter table public.inventory_stock_filter_settings enable row level security;
grant select, update on public.inventory_stock_filter_settings to authenticated;
create policy "authenticated reads inventory stock filter settings" on public.inventory_stock_filter_settings for select to authenticated using(true);
create policy "master updates inventory stock filter settings" on public.inventory_stock_filter_settings for update to authenticated using(exists(select 1 from public.users where id=auth.uid() and oss_role='master')) with check(exists(select 1 from public.users where id=auth.uid() and oss_role='master'));
