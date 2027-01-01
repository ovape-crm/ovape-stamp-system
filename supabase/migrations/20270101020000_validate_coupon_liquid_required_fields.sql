-- 누락된 쿠폰 수량과 분류도 잘못된 선택으로 처리한다.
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
  old_composition jsonb;
  new_composition jsonb;
begin
  if not (coalesce(new.jsonb, '{}'::jsonb) ? 'couponUse') then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if old.jsonb->'couponUse' is not distinct from new.jsonb->'couponUse'
      and old.jsonb->'items' is not distinct from new.jsonb->'items' then
      return new;
    end if;
    if old.jsonb->'couponUse' is not null and new.jsonb->'couponUse' is not null
      and (coalesce(new.jsonb->'couponUse'->>'saleKind', '') in ('event', 'basic')
        or old.jsonb->'couponUse'->>'saleKind' is not distinct from new.jsonb->'couponUse'->>'saleKind')
      and old.jsonb->'couponUse'->>'quantity' is not distinct from new.jsonb->'couponUse'->>'quantity'
      and old.jsonb->'couponUse'->>'breathType' is not distinct from new.jsonb->'couponUse'->>'breathType'
      and coalesce(nullif(old.jsonb->'couponUse'->>'saleKind', ''), 'event') is not distinct from coalesce(nullif(new.jsonb->'couponUse'->>'saleKind', ''), 'event') then
      select coalesce(jsonb_agg(jsonb_build_array(coalesce(nullif(item->>'itemId', ''), item->>'itemName'), item->>'quantity', item->>'liquidSaleKind', coalesce(item->>'outboundRuleType', 'standard')) order by coalesce(nullif(item->>'itemId', ''), item->>'itemName'), item->>'quantity', item->>'liquidSaleKind', coalesce(item->>'outboundRuleType', 'standard')), '[]'::jsonb)
      into old_composition
      from jsonb_array_elements(case when jsonb_typeof(old.jsonb->'items') = 'array' then old.jsonb->'items' else '[]'::jsonb end) as item;
      select coalesce(jsonb_agg(jsonb_build_array(coalesce(nullif(item->>'itemId', ''), item->>'itemName'), item->>'quantity', item->>'liquidSaleKind', coalesce(item->>'outboundRuleType', 'standard')) order by coalesce(nullif(item->>'itemId', ''), item->>'itemName'), item->>'quantity', item->>'liquidSaleKind', coalesce(item->>'outboundRuleType', 'standard')), '[]'::jsonb)
      into new_composition
      from jsonb_array_elements(case when jsonb_typeof(new.jsonb->'items') = 'array' then new.jsonb->'items' else '[]'::jsonb end) as item;
      if old_composition = new_composition then
        return new;
      end if;
    end if;
  end if;

  coupon := new.jsonb->'couponUse';
  coupon_quantity_text := coupon->>'quantity';
  coupon_breath_type := coupon->>'breathType';
  coupon_sale_kind := coupon->>'saleKind';

  if coalesce(coupon_quantity_text, '') !~ '^[1-9][0-9]*$'
    or coalesce(coupon_breath_type, '') not in ('mtl', 'dtl')
    or coalesce(coupon_sale_kind, '') not in ('event', 'basic') then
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

revoke all on function public.guard_coupon_liquid_quantity() from public, anon, authenticated;
