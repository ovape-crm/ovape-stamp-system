import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { initializeCostTestDb, master } from "./helpers/cost-db-fixture.mjs";

test("완료 입고 품목명을 바꾸면 FIFO 원가층과 원가 이벤트의 품목 ID도 함께 바뀐다", async () => {
  const db = new PGlite();
  try {
    await initializeCostTestDb(db);
    await db.exec(`
      insert into public.items(id,item_name) values (1,'메가킥 망고 30ml'),(2,'(RE) 메가킥 망고 30ml');
      insert into public.inventory_purchase_orders(id,created_by) values ('00000000-0000-0000-0000-000000000101','${master}');
      insert into public.inventory_purchase_order_lines(id,order_id,item_name,ordered_quantity,pending_quantity,received_quantity)
      values ('00000000-0000-0000-0000-000000000102','00000000-0000-0000-0000-000000000101','메가킥 망고 30ml',4,0,4);
      insert into public.inventory_purchase_receipts(id,order_id) values ('00000000-0000-0000-0000-000000000103','00000000-0000-0000-0000-000000000101');
      insert into public.inventory_purchase_receipt_lines(id,receipt_id,order_line_id,item_name,quantity,unit_price)
      values ('00000000-0000-0000-0000-000000000104','00000000-0000-0000-0000-000000000103','00000000-0000-0000-0000-000000000102','메가킥 망고 30ml',4,1000);
      insert into public.inventory_balances(item_name,quantity) values ('메가킥 망고 30ml',4);
      insert into public.inventory_movements(item_name,movement_type,quantity_delta,quantity_after,reference_type,reference_id)
      values ('메가킥 망고 30ml','purchase_in',4,4,'purchase_receipt','00000000-0000-0000-0000-000000000103');
      select public.create_inventory_cost_layer('purchase_in',now(),1,'메가킥 망고 30ml',4,1000,'confirmed','back','purchase_receipt','00000000-0000-0000-0000-000000000103','00000000-0000-0000-0000-000000000104',null,'{}');
      update public.inventory_purchase_order_lines set item_name='(RE) 메가킥 망고 30ml' where id='00000000-0000-0000-0000-000000000102';
    `);
    const layers = await db.query("select item_id,item_name,remaining_quantity from public.inventory_cost_layers");
    const events = await db.query("select item_id,item_name from public.inventory_cost_events where reference_type='purchase_receipt'");
    const balances = await db.query("select item_name,quantity from public.inventory_balances order by item_name");
    assert.deepEqual(layers.rows, [{ item_id: 2, item_name: "(RE) 메가킥 망고 30ml", remaining_quantity: 4 }]);
    assert.deepEqual(events.rows, [{ item_id: 2, item_name: "(RE) 메가킥 망고 30ml" }]);
    assert.deepEqual(balances.rows, [
      { item_name: "(RE) 메가킥 망고 30ml", quantity: 4 },
      { item_name: "메가킥 망고 30ml", quantity: 0 },
    ]);
  } finally {
    await db.close();
  }
});
