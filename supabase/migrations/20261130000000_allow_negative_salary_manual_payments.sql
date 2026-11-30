alter table public.work_journal_manual_payments
  drop constraint if exists work_journal_manual_payments_wage_amount_check,
  drop constraint if exists work_journal_manual_payments_amount_check;

alter table public.work_journal_manual_payments
  add constraint work_journal_manual_payments_wage_amount_check
    check (payment_kind = 'salary' or wage_amount >= 0),
  add constraint work_journal_manual_payments_amount_check
    check (
      (payment_kind = 'salary' and amount <> 0)
      or (payment_kind = 'advance' and amount > 0)
    );
