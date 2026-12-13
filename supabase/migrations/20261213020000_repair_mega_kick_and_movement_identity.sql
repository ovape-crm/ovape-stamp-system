-- 남은 원가층의 품목 귀속과 재고변동 표시를 현재 품목 ID 기준으로 일치시킨다.
do $$
declare v_target_id bigint; v_layer_id uuid; v_event_id uuid; v_source_count integer; v_target_stock integer;
begin
  select id into v_target_id from public.items where btrim(item_name)='(RE) 메가킥 망고 30ml';
  if v_target_id is null then raise exception 'RE_MANGO_ITEM_NOT_FOUND'; end if;
  select l.id,l.source_event_id into v_layer_id,v_event_id
  from public.inventory_cost_layers l join public.inventory_cost_events e on e.id=l.source_event_id
  where btrim(l.item_name)='메가킥 망고 30ml' and l.remaining_quantity=4
    and l.original_quantity=4 and l.unit_cost=4950 and e.event_at::date='2026-11-26'
  for update;
  get diagnostics v_source_count = row_count;
  if v_source_count<>1 then raise exception 'RE_MANGO_LAYER_NOT_UNIQUE:%',v_source_count; end if;
  select coalesce(quantity,0) into v_target_stock from public.inventory_balances where item_name='(RE) 메가킥 망고 30ml';
  if v_target_stock<4 then raise exception 'RE_MANGO_TARGET_STOCK_INSUFFICIENT:%',v_target_stock; end if;
  update public.inventory_cost_layers set item_id=v_target_id,item_name='(RE) 메가킥 망고 30ml' where id=v_layer_id;
  update public.inventory_cost_events set item_id=v_target_id,item_name='(RE) 메가킥 망고 30ml',metadata=metadata||jsonb_build_object('itemIdentityCorrection','2026-12-13 mega kick mango FIFO correction') where id=v_event_id;
end $$;

-- 출고 수정 행은 이동 당시 이름 대신 현재 품목 ID로 FIFO 원가를 찾는다.
create or replace function public.get_inventory_movement_unit_prices(p_movement_ids uuid[])
returns jsonb language sql stable security definer set search_path=public as $$
  select coalesce(jsonb_object_agg(m.id::text,case
    when not public.is_inventory_item_tracked(btrim(m.item_name)) then 0
    when m.quantity_delta<0 and c.n>0 then c.unit_cost
    else coalesce(m.unit_price,c.unit_cost) end),'{}'::jsonb)
  from public.inventory_movements m
  cross join lateral (select min(i.id) item_id from public.items i where normalize(btrim(i.item_name),NFC)=normalize(btrim(m.item_name),NFC)) current_item
  cross join lateral(select count(*) n,case when bool_or(e.total_cost is null) then null else round(sum(e.total_cost)::numeric/nullif(sum(e.quantity),0))::integer end unit_cost
    from public.inventory_cost_events e
    where e.reference_id=m.reference_id
      and (e.item_name=btrim(m.item_name) or e.item_id=current_item.item_id)
      and ((m.reference_type='outbound_log' and e.reference_type='stamp_log' and e.direction=case when m.inventory_action in ('exchange_in','adjustment_in') then 'in' else 'out' end)
        or (m.reference_type='after_service_outbound' and e.reference_type='after_service_outbound')
        or (m.reference_type in ('purchase_receipt','purchase_receipt_reversal') and e.reference_type='purchase_receipt'))
  ) c
  where m.id=any(coalesce(p_movement_ids,array[]::uuid[]))
    and exists(select 1 from public.users where id=auth.uid() and oss_role='master');
$$;

-- 이전 품목명으로 남은 변동도 연결표의 현재 품목명으로 집계한다.
create or replace function public.get_inventory_movement_summary(p_start_date date,p_end_date date,p_movement_group text default null,p_search text default null,p_sort_key text default 'code',p_sort_direction text default 'asc',p_limit integer default 20,p_offset integer default 0)
returns jsonb language sql stable security definer set search_path=public as $$
 with base as (
  select coalesce(current_item.item_name,m.item_name) item_name,case when m.quantity_delta>=0 then 'in' else 'out' end direction,(m.created_at at time zone 'Asia/Seoul')::date movement_date,m.quantity_delta
  from inventory_movements m left join inventory_renewal_item_links link on link.legacy_item_name=normalize(btrim(m.item_name),NFC)
  left join items current_item on current_item.id=link.item_id
  where m.created_at>=p_start_date::timestamp at time zone 'Asia/Seoul' and m.created_at<(p_end_date+1)::timestamp at time zone 'Asia/Seoul' and coalesce(m.reference_type,'')<>'historical_sheet_import_repair'
   and (p_movement_group is null or (p_movement_group='in' and m.quantity_delta>0) or (p_movement_group='out' and m.quantity_delta<0))
 ), grouped as (select item_name,direction,sum(quantity_delta)::integer total_quantity,jsonb_object_agg(to_char(movement_date,'YYYY-MM-DD'),daily_quantity) quantities from (select item_name,direction,movement_date,sum(quantity_delta)::integer daily_quantity from base group by 1,2,3) d group by 1,2), rows as (select g.*,coalesce((select item_code from items i where btrim(i.item_name)=btrim(g.item_name) order by id limit 1),'') item_code from grouped g), filtered as (select * from rows where nullif(btrim(p_search),'') is null or item_name ilike '%'||btrim(p_search)||'%' or item_code ilike '%'||btrim(p_search)||'%'), paged as (select * from filtered order by case when p_sort_key='name' then item_name else item_code end, item_name,direction offset greatest(p_offset,0) limit least(greatest(p_limit,1),100))
 select jsonb_build_object('total',(select count(*) from filtered),'rows',coalesce((select jsonb_agg(jsonb_build_object('itemName',item_name,'itemCode',item_code,'direction',direction,'totalQuantity',total_quantity,'quantities',quantities)) from paged),'[]'::jsonb));
$$;
