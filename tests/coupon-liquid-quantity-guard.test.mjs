import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("쿠폰 검증은 정상 수량만 허용하고 메모만 바꾼 과거 이력은 유지한다", async () => {
  const db = new PGlite();
  try {
    await db.exec("create role anon; create role authenticated; create table public.logs (id bigint generated always as identity primary key, jsonb jsonb);");
    for (const file of ["20261213030000_guard_coupon_liquid_quantity.sql", "20270101020000_validate_coupon_liquid_required_fields.sql"]) {
      await db.exec(await readFile(new URL(`../supabase/migrations/${file}`, import.meta.url), "utf8"));
    }
    const add = (value) => db.query("insert into public.logs (jsonb) values ($1) returning id", [value]);
    const couponUse = { quantity: 2, breathType: "mtl", saleKind: "event" };
    const line = (quantity, liquidSaleKind = "mtl_event", outboundRuleType = "standard") => ({ quantity, liquidSaleKind, outboundRuleType });
    await add({ couponUse, items: [line(1), line(1)] });
    for (const breathType of ["mtl", "dtl"]) {
      for (const saleKind of ["event", "basic"]) {
        await add({ couponUse: { quantity: 2, breathType, saleKind }, items: [line(1, `${breathType}_${saleKind}`), line(1, `${breathType}_${saleKind}`)] });
      }
    }
    await add({ items: [line(1)] });
    for (const value of [
      { couponUse, items: [line(1)] },
      { couponUse, items: [line(2, "mtl_basic")] },
      { couponUse, items: [line(2, "mtl_event", "service")] },
    ]) await assert.rejects(add(value), /COUPON_LIQUID_QUANTITY_MISMATCH/);
    for (const invalidCoupon of [null, {}, { breathType: "mtl", saleKind: "event" }, { quantity: 1, saleKind: "event" }, { quantity: 1, breathType: "mtl" }, { quantity: 0, breathType: "mtl", saleKind: "event" }]) {
      await assert.rejects(add({ couponUse: invalidCoupon, items: [line(3)] }), /INVALID_COUPON_LIQUID_SELECTION/);
    }
    await assert.rejects(db.query("update public.logs set jsonb = $1 where id = 1", [{ couponUse, items: [line(1)] }]), /COUPON_LIQUID_QUANTITY_MISMATCH/);
    await assert.rejects(db.query("update public.logs set jsonb = $1 where id = 1", [{ couponUse: { quantity: 2, breathType: "mtl" }, items: [line(1), line(1)] }]), /INVALID_COUPON_LIQUID_SELECTION/);
    await db.exec("alter table public.logs disable trigger guard_coupon_liquid_quantity_trigger");
    const legacy = await add({ couponUse, items: [line(1)], note: "기존" });
    await db.exec("alter table public.logs enable trigger guard_coupon_liquid_quantity_trigger");
    await db.query("update public.logs set jsonb = jsonb_set(jsonb, '{note}', to_jsonb('수정'::text)) where id = $1", [legacy.rows[0].id]);
    const saved = await db.query("select jsonb->>'note' as note from public.logs where id = $1", [legacy.rows[0].id]);
    assert.equal(saved.rows[0].note, "수정");
    await db.exec("alter table public.logs disable trigger guard_coupon_liquid_quantity_trigger");
    const oldFormat = await add({ couponUse: { quantity: 1, breathType: "mtl" }, items: [{ itemId: "42", itemName: "과거 액상", quantity: 1 }] });
    const oldCustom = await add({ couponUse: { quantity: 1, breathType: "custom" }, items: [{ itemId: "43", quantity: 1 }] });
    await db.exec("alter table public.logs enable trigger guard_coupon_liquid_quantity_trigger");
    const normalized = { couponUse: { quantity: 1, breathType: "mtl", saleKind: "event" }, items: [{ itemId: "42", itemName: "과거 액상", quantity: 1, outboundRuleType: "standard", remark: "메모 수정" }] };
    await db.query("update public.logs set jsonb = $1 where id = $2", [normalized, oldFormat.rows[0].id]);
    await db.query("update public.logs set jsonb = $1 where id = $2", [{ couponUse: { quantity: 1, breathType: "custom", saleKind: "event" }, items: [{ itemId: "43", quantity: 1, outboundRuleType: "standard", remark: "메모 수정" }] }, oldCustom.rows[0].id]);
    await assert.rejects(db.query("update public.logs set jsonb = $1 where id = $2", [{ ...normalized, items: [{ ...normalized.items[0], quantity: 2 }] }, oldFormat.rows[0].id]), /COUPON_LIQUID_QUANTITY_MISMATCH/);
    await assert.rejects(db.query("update public.logs set jsonb = $1 where id = $2", [{ ...normalized, couponUse: { ...normalized.couponUse, saleKind: "basic" } }, oldFormat.rows[0].id]), /COUPON_LIQUID_QUANTITY_MISMATCH/);
  } finally { await db.close(); }
});
