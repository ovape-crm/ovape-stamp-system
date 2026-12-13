-- 원가층의 과거 품목명·수량·단가·FIFO 순서는 보존한다.
-- 출고 시에는 현재 품목 ID와 과거 이름 연결표를 함께 사용해, 이름 변경 뒤에도
-- 같은 품목의 남은 원가층을 이어서 차감한다.
create or replace function public.allocate_inventory_cost_fifo(
  p_event_type text,p_event_at timestamptz,p_item_id bigint,p_item_name text,p_quantity integer,
  p_reference_type text,p_reference_id text,p_reference_line_key text default '',p_settlement_effect text default 'none',p_metadata jsonb default '{}'
) returns uuid language plpgsql security definer set search_path=public as $$
declare
  e public.inventory_cost_events%rowtype;
  l public.inventory_cost_layers%rowtype;
  v_left integer:=p_quantity;
  v_take integer;
  v_total bigint:=0;
  v_pending boolean:=false;
  v_allocated integer;
  v_item_id bigint:=p_item_id;
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;
  if p_quantity is null or p_quantity<=0 or p_event_at is null or coalesce(btrim(p_item_name),'')='' then raise exception 'INVALID_COST_EVENT'; end if;

  -- 호출자가 품목 ID를 전달하지 않은 기존 경로도, 현재 이름이 유일하면 ID를 복구한다.
  if v_item_id is null then
    select min(item.id) into v_item_id
    from public.items item
    where btrim(item.item_name)=btrim(p_item_name)
    having count(*)=1;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    case when v_item_id is null then 'name:'||btrim(p_item_name) else 'item:'||v_item_id::text end,
    0
  ));

  select * into e from public.inventory_cost_events where reference_type=p_reference_type and reference_id=p_reference_id
    and reference_line_key=coalesce(p_reference_line_key,'') and event_type=p_event_type for update;
  if found then
    if e.quantity<>p_quantity or e.item_name<>btrim(p_item_name) or e.event_at<>p_event_at then raise exception '기존 출고와 원가 배정 요청이 다릅니다.'; end if;
    select coalesce(sum(quantity),0) into v_allocated from public.inventory_cost_allocations where outbound_event_id=e.id;
    if v_allocated<>p_quantity then raise exception '기존 출고 원가 연결이 불완전합니다.'; end if;
    return e.id;
  end if;

  insert into public.inventory_cost_events(event_type,event_at,item_id,item_name,direction,quantity,reference_type,reference_id,reference_line_key,settlement_effect,metadata,created_by)
  values(p_event_type,p_event_at,v_item_id,btrim(p_item_name),'out',p_quantity,p_reference_type,p_reference_id,coalesce(p_reference_line_key,''),p_settlement_effect,coalesce(p_metadata,'{}'),auth.uid()) returning * into e;

  for l in
    select layer.*
    from public.inventory_cost_layers layer
    join public.inventory_cost_events source on source.id=layer.source_event_id
    left join public.inventory_renewal_item_links legacy_link
      on legacy_link.legacy_item_name=normalize(btrim(layer.item_name), NFC)
    where layer.remaining_quantity>0
      and source.event_at<=p_event_at
      and (
        (v_item_id is not null and coalesce(layer.item_id,legacy_link.item_id)=v_item_id)
        or (v_item_id is null and layer.item_name=btrim(p_item_name))
      )
    order by layer.queue_sequence,source.event_at,layer.created_at,layer.id
    for update of layer
  loop
    exit when v_left=0;
    v_take:=least(v_left,l.remaining_quantity);
    insert into public.inventory_cost_allocations(outbound_event_id,source_layer_id,quantity,unit_cost) values(e.id,l.id,v_take,l.unit_cost);
    update public.inventory_cost_layers set remaining_quantity=remaining_quantity-v_take where id=l.id;
    if l.unit_cost is null then v_pending:=true; else v_total:=v_total+v_take::bigint*l.unit_cost; end if;
    v_left:=v_left-v_take;
  end loop;

  if v_left>0 then
    raise exception '% 품목의 원가층이 %개 부족합니다.', btrim(p_item_name), v_left;
  end if;
  update public.inventory_cost_events set total_cost=case when v_pending then null else v_total::integer end where id=e.id;
  return e.id;
end $$;

revoke all on function public.allocate_inventory_cost_fifo(
  text,timestamptz,bigint,text,integer,text,text,text,text,jsonb
) from public,anon,authenticated;

-- 이후 생성되는 입고 원가층도 호출 경로가 품목 ID를 생략했더라도 현재 품목 ID를 기록한다.
create or replace function public.create_inventory_cost_layer(
  p_event_type text,p_event_at timestamptz,p_item_id bigint,p_item_name text,p_quantity integer,
  p_unit_cost integer,p_cost_status text,p_queue_position text,p_reference_type text,p_reference_id text,
  p_reference_line_key text default '',p_source_layer_id uuid default null,p_metadata jsonb default '{}'
) returns uuid language plpgsql security definer set search_path=public as $$
declare
  v_event_id uuid;
  v_sequence numeric(30,6);
  v_item_id bigint:=p_item_id;
  e public.inventory_cost_events%rowtype;
  l public.inventory_cost_layers%rowtype;
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;
  if coalesce(btrim(p_item_name),'')='' or p_quantity is null or p_quantity<=0 or p_event_at is null then raise exception 'INVALID_COST_EVENT'; end if;
  if p_queue_position not in ('front','back') or p_queue_position is null then raise exception 'INVALID_QUEUE_POSITION'; end if;
  if p_cost_status not in ('confirmed','pending') or p_cost_status is null
    or (p_cost_status='confirmed' and (p_unit_cost is null or p_unit_cost<0))
    or (p_cost_status='pending' and p_unit_cost is not null) then raise exception 'INVALID_UNIT_COST'; end if;

  if v_item_id is null then
    select min(item.id) into v_item_id
    from public.items item
    where btrim(item.item_name)=btrim(p_item_name)
    having count(*)=1;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    case when v_item_id is null then 'name:'||btrim(p_item_name) else 'item:'||v_item_id::text end,
    0
  ));
  select * into e from public.inventory_cost_events where reference_type=p_reference_type and reference_id=p_reference_id
    and reference_line_key=coalesce(p_reference_line_key,'') and event_type=p_event_type for update;
  if found then
    select * into l from public.inventory_cost_layers where source_event_id=e.id;
    if l.id is null or e.quantity<>p_quantity or l.original_quantity<>p_quantity
      or e.item_name<>btrim(p_item_name) or e.event_at<>p_event_at
      or l.source_layer_id is distinct from p_source_layer_id then raise exception '기존 입고층과 생성 요청이 다릅니다. 원가 연결을 확인하세요.'; end if;
    return e.id;
  end if;
  if p_queue_position='front' then
    select coalesce(min(layer.queue_sequence)-1,0) into v_sequence
    from public.inventory_cost_layers layer
    left join public.inventory_renewal_item_links legacy_link
      on legacy_link.legacy_item_name=normalize(btrim(layer.item_name), NFC)
    where (v_item_id is not null and coalesce(layer.item_id,legacy_link.item_id)=v_item_id)
      or (v_item_id is null and layer.item_name=btrim(p_item_name));
  else
    select coalesce(max(layer.queue_sequence)+1,0) into v_sequence
    from public.inventory_cost_layers layer
    left join public.inventory_renewal_item_links legacy_link
      on legacy_link.legacy_item_name=normalize(btrim(layer.item_name), NFC)
    where (v_item_id is not null and coalesce(layer.item_id,legacy_link.item_id)=v_item_id)
      or (v_item_id is null and layer.item_name=btrim(p_item_name));
  end if;

  insert into public.inventory_cost_events(event_type,event_at,item_id,item_name,direction,quantity,total_cost,reference_type,reference_id,reference_line_key,settlement_effect,metadata,created_by)
  values(p_event_type,p_event_at,v_item_id,btrim(p_item_name),'in',p_quantity,p_quantity*p_unit_cost,p_reference_type,p_reference_id,coalesce(p_reference_line_key,''),'none',coalesce(p_metadata,'{}')||jsonb_build_object('queuePosition',p_queue_position),auth.uid())
  returning id into v_event_id;

  insert into public.inventory_cost_layers(source_event_id,item_id,item_name,original_quantity,remaining_quantity,unit_cost,queue_sequence,cost_status,source_layer_id)
  values(v_event_id,v_item_id,btrim(p_item_name),p_quantity,p_quantity,p_unit_cost,v_sequence,p_cost_status,p_source_layer_id);
  return v_event_id;
end $$;

revoke all on function public.create_inventory_cost_layer(
  text,timestamptz,bigint,text,integer,integer,text,text,text,text,text,uuid,jsonb
) from public,anon,authenticated;
