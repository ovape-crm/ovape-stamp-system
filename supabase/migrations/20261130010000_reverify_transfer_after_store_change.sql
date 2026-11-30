-- 출고 이력의 매장이 변경되면, 아직 마감하지 않은 날짜의 이체 확인을 다시 받는다.
create or replace function public.invalidate_open_transfer_verification_on_payer_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_business_date date;
  v_transfer_identity_changed boolean;
begin
  if new.category not in ('stamp', 'reservation') then
    return new;
  end if;

  v_transfer_identity_changed :=
    old.jsonb->>'transferPayerName' is distinct from new.jsonb->>'transferPayerName'
    or old.jsonb->>'xCustomerName' is distinct from new.jsonb->>'xCustomerName'
    or old.jsonb->>'xPhoneLastDigits' is distinct from new.jsonb->>'xPhoneLastDigits'
    or old.jsonb->>'storeName' is distinct from new.jsonb->>'storeName';

  if not v_transfer_identity_changed then
    return new;
  end if;

  v_business_date := (new.created_at at time zone 'Asia/Seoul')::date;

  delete from public.daily_closing_transfer_verifications verification
  where verification.business_date = v_business_date
    and not exists (
      select 1
      from public.daily_closing_reports report
      where report.business_date = v_business_date
    );

  return new;
end;
$$;
