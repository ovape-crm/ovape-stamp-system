-- 품목 ID가 빠진 과거 원가층 중 현재 품목명과 정확히 일치하는 경우만 안전하게 연결한다.
-- 이름이 없거나 재사용·중복된 경우에는 어떤 품목에도 임의 연결하지 않는다.
with unresolved_names as (
  select distinct normalize(btrim(layer.item_name), NFC) as legacy_item_name
  from public.inventory_cost_layers layer
  join public.inventory_cost_events event on event.id = layer.source_event_id
  left join public.inventory_renewal_item_links existing_link
    on existing_link.legacy_item_name = normalize(btrim(layer.item_name), NFC)
  where coalesce(layer.item_id, event.item_id, existing_link.item_id) is null
    and btrim(layer.item_name) <> ''
), exact_matches as (
  select unresolved.legacy_item_name, min(item.id) as item_id
  from unresolved_names unresolved
  join public.items item
    on normalize(btrim(item.item_name), NFC) = unresolved.legacy_item_name
  group by unresolved.legacy_item_name
  having count(*) = 1
), actor as (
  select coalesce(auth.uid(), (select id from public.users where oss_role = 'master' order by created_at limit 1)) as id
)
insert into public.inventory_renewal_item_links(legacy_item_name, item_id, updated_by)
select match.legacy_item_name, match.item_id, actor.id
from exact_matches match cross join actor
where actor.id is not null
on conflict (legacy_item_name) do nothing;
