-- 완료 입고 품목명을 바꿀 때는 표기명뿐 아니라 현재 품목 ID도 함께 옮긴다.
-- 그렇지 않으면 원가층 화면과 FIFO 출고가 이전 품목 ID를 우선해, 변경한 제품의
-- 재고는 있어도 원가층을 찾지 못할 수 있다.
create or replace function public.sync_received_purchase_line_name()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_remaining integer;
  v_target_item_id bigint;
begin
  if new.item_name is not distinct from old.item_name
    or old.received_quantity <= 0 then
    return new;
  end if;

  -- 수량 관리 품목은 정확히 하나의 현재 품목으로만 이름 변경을 허용한다.
  -- 동명이품이거나 존재하지 않는 이름으로는 완료 입고의 원가 출처를 옮기지 않는다.
  select min(item.id) into v_target_item_id
  from public.items item
  where normalize(btrim(item.item_name), NFC) = normalize(btrim(new.item_name), NFC)
  having count(*) = 1;
  if v_target_item_id is null and public.is_inventory_item_tracked(btrim(new.item_name)) then
    raise exception 'RECEIVED_ITEM_RENAME_TARGET_NOT_UNIQUE';
  end if;

  if exists (
    select 1
    from public.inventory_purchase_receipt_lines line
    join public.inventory_purchase_receipt_lines another
      on another.receipt_id = line.receipt_id
     and another.item_name = old.item_name
     and another.id <> line.id
    where line.order_line_id = old.id
  ) then
    raise exception 'RECEIVED_ITEM_RENAME_AMBIGUOUS';
  end if;

  update public.inventory_purchase_receipt_lines
  set item_name = new.item_name
  where order_line_id = old.id;

  update public.inventory_cost_events event
  set item_name = new.item_name,
      item_id = v_target_item_id
  where event.reference_type = 'purchase_receipt'
    and event.reference_line_key in (
      select id::text
      from public.inventory_purchase_receipt_lines
      where order_line_id = old.id
    );

  update public.inventory_cost_layers layer
  set item_name = new.item_name,
      item_id = v_target_item_id
  where layer.source_event_id in (
    select id
    from public.inventory_cost_events
    where reference_type = 'purchase_receipt'
      and reference_line_key in (
        select id::text
        from public.inventory_purchase_receipt_lines
        where order_line_id = old.id
      )
  );

  update public.inventory_movements movement
  set item_name = new.item_name
  where movement.reference_type = 'purchase_receipt'
    and movement.reference_id in (
      select receipt_id::text
      from public.inventory_purchase_receipt_lines
      where order_line_id = old.id
    )
    and movement.item_name = old.item_name
    and movement.movement_type = 'purchase_in';

  select coalesce(sum(remaining_quantity), 0)::integer into v_remaining
  from public.inventory_cost_layers layer
  where layer.source_event_id in (
    select id
    from public.inventory_cost_events
    where reference_type = 'purchase_receipt'
      and reference_line_key in (
        select id::text
        from public.inventory_purchase_receipt_lines
        where order_line_id = old.id
      )
  );

  if v_remaining <> 0 then
    update public.inventory_balances
    set quantity = quantity - v_remaining, updated_at = now()
    where item_name = old.item_name;

    insert into public.inventory_balances(item_name, quantity, updated_at)
    values(new.item_name, v_remaining, now())
    on conflict(item_name) do update
      set quantity = inventory_balances.quantity + excluded.quantity,
          updated_at = now();
  end if;

  return new;
end;
$$;

drop trigger if exists sync_received_purchase_line_name_trigger
  on public.inventory_purchase_order_lines;
create trigger sync_received_purchase_line_name_trigger
after update of item_name on public.inventory_purchase_order_lines
for each row execute function public.sync_received_purchase_line_name();
