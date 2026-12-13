import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { initializeCostTestDb, master } from "./helpers/cost-db-fixture.mjs";

const db = new PGlite();
const query = async (sql, args = []) => (await db.query(sql, args)).rows;

before(async () => initializeCostTestDb(db));
after(async () => db.close());

test("품목명을 변경해도 같은 품목 ID의 기존 FIFO 원가층을 차감한다", async () => {
  await db.exec("begin");
  try {
    await query("insert into items(id,item_name) values(1,'기존 품목명')");
    await query(
      "select create_inventory_cost_layer('purchase_in','2026-11-01',1,'기존 품목명',2,100,'confirmed','back','test','receipt-1')",
    );
    await query("update items set item_name='변경된 품목명' where id=1");
    await query(
      "insert into inventory_renewal_item_links(legacy_item_name,item_id,updated_by) values('기존 품목명',1,$1)",
      [master],
    );

    await query(
      "select allocate_inventory_cost_fifo('sale_out','2026-11-02',1,'변경된 품목명',2,'stamp_log','900','0','sale_cogs','{}')",
    );

    const [layer] = await query(
      "select item_name,remaining_quantity from inventory_cost_layers",
    );
    const [outbound] = await query(
      "select item_id,item_name,total_cost from inventory_cost_events where reference_id='900'",
    );
    assert.deepEqual(layer, { item_name: "기존 품목명", remaining_quantity: 0 });
    assert.deepEqual(outbound, { item_id: 1, item_name: "변경된 품목명", total_cost: 200 });
  } finally {
    await db.exec("rollback");
  }
});

test("품목 ID가 생략된 새 원가층도 현재 품목 ID를 기록한다", async () => {
  await db.exec("begin");
  try {
    await query("insert into items(id,item_name) values(2,'현재 품목명')");
    await query(
      "select create_inventory_cost_layer('purchase_in','2026-11-01',null,'현재 품목명',1,100,'confirmed','back','test','receipt-2')",
    );
    const [layer] = await query("select item_id,item_name from inventory_cost_layers");
    assert.deepEqual(layer, { item_id: 2, item_name: "현재 품목명" });
  } finally {
    await db.exec("rollback");
  }
});

test("부족한 FIFO 원가층은 품목명과 부족 수량으로 안내한다", async () => {
  await db.exec("begin");
  try {
    await query("insert into items(id,item_name) values(3,'원가층 부족 품목')");
    await assert.rejects(
      query(
        "select allocate_inventory_cost_fifo('sale_out','2026-11-02',3,'원가층 부족 품목',1,'stamp_log','901','0','sale_cogs','{}')",
      ),
      /원가층 부족 품목 품목의 원가층이 1개 부족합니다/,
    );
  } finally {
    await db.exec("rollback");
  }
});
