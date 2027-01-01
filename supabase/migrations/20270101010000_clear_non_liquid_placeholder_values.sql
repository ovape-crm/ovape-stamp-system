-- Preserve original values before removing non-liquid placeholder values.
begin;
lock table public.items in share row exclusive mode;
lock table public.item_categories in share mode;
create table if not exists public.non_liquid_placeholder_cleanup_backup_20270101 (
  item_id bigint primary key,
  item_name text not null,
  category_id bigint,
  liquid_type text,
  liquid_flavor text,
  backed_up_at timestamptz not null default now()
);

alter table public.non_liquid_placeholder_cleanup_backup_20270101 enable row level security;
revoke all on public.non_liquid_placeholder_cleanup_backup_20270101 from public, anon, authenticated;

insert into public.non_liquid_placeholder_cleanup_backup_20270101
  (item_id, item_name, category_id, liquid_type, liquid_flavor)
select i.id, i.item_name, i.category_id, i.liquid_type, i.liquid_flavor
from public.items i
join public.item_categories c on c.id = i.category_id
where c.is_liquid_category = false
  and (trim(i.liquid_type) in ('X', '예약상품', '테스트')
    or trim(i.liquid_flavor) in ('X', '예약상품', '테스트'))
on conflict (item_id) do nothing;

update public.items i
set liquid_type = case when trim(i.liquid_type) in ('X', '예약상품', '테스트') then null else i.liquid_type end,
    liquid_flavor = case when trim(i.liquid_flavor) in ('X', '예약상품', '테스트') then null else i.liquid_flavor end
from public.item_categories c
where c.id = i.category_id and c.is_liquid_category = false
  and (trim(i.liquid_type) in ('X', '예약상품', '테스트')
    or trim(i.liquid_flavor) in ('X', '예약상품', '테스트'));
commit;
