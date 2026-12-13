-- 쿠폰 사용 출고는 선택한 호흡 방식·판매 분류의 액상 수량을 반드시 포함해야 한다.
-- 기존 이력의 메모·결제정보만 수정할 때는 저장 당시의 품목·쿠폰 구성을 그대로 보존한다.
create or replace function public.guard_coupon_liquid_quantity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  coupon jsonb;
  coupon_quantity_text text;
  coupon_quantity integer;
  coupon_breath_type text;
  coupon_sale_kind text;
  target_liquid_sale_kind text;
  target_liquid_quantity integer;
begin
  if not (coalesce(new.jsonb, '{}'::jsonb) ? 'couponUse') then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if old.jsonb->'couponUse' is not distinct from new.jsonb->'couponUse'
      and old.jsonb->'items' is not distinct from new.jsonb->'items' then
      return new;
    end if;
  end if;

  coupon := new.jsonb->'couponUse';
  coupon_quantity_text := coupon->>'quantity';
  coupon_breath_type := coupon->>'breathType';
  coupon_sale_kind := coupon->>'saleKind';

  if coupon_quantity_text !~ '^[1-9][0-9]*$'
    or coupon_breath_type not in ('mtl', 'dtl')
    or coupon_sale_kind not in ('event', 'basic') then
    raise exception 'INVALID_COUPON_LIQUID_SELECTION';
  end if;

  coupon_quantity := coupon_quantity_text::integer;
  target_liquid_sale_kind := coupon_breath_type || '_' || coupon_sale_kind;

  select coalesce(sum(
    case
      when coalesce(item->>'quantity', '') ~ '^[0-9]+$'
        then (item->>'quantity')::integer
      else 0
    end
  ), 0)
  into target_liquid_quantity
  from jsonb_array_elements(
    case
      when jsonb_typeof(new.jsonb->'items') = 'array' then new.jsonb->'items'
      else '[]'::jsonb
    end
  ) as item
  where item->>'liquidSaleKind' = target_liquid_sale_kind
    and coalesce(item->>'outboundRuleType', 'standard') = 'standard';

  if target_liquid_quantity < coupon_quantity then
    raise exception 'COUPON_LIQUID_QUANTITY_MISMATCH'
      using detail = format(
        'coupon=%s, liquid_sale_kind=%s, quantity=%s',
        coupon_quantity,
        target_liquid_sale_kind,
        target_liquid_quantity
      );
  end if;

  return new;
end;
$$;

drop trigger if exists guard_coupon_liquid_quantity_trigger on public.logs;
create trigger guard_coupon_liquid_quantity_trigger
before insert or update of jsonb on public.logs
for each row execute function public.guard_coupon_liquid_quantity();

revoke all on function public.guard_coupon_liquid_quantity() from public, anon, authenticated;
