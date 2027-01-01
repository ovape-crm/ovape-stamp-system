import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("비액상의 지정된 값만 백업 후 비우고 나머지 값은 유지한다", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create table public.item_categories (id bigint primary key, is_liquid_category boolean);
      create table public.items (id bigint primary key, item_name text not null, category_id bigint, liquid_type text, liquid_flavor text);
      insert into public.item_categories values (1,false),(2,true);
      insert into public.items values
        (1,'기기',1,'X','예약상품'),
        (2,'액상',2,'X','테스트'),
        (3,'비액상',1,'실제 정보','테스트'),
        (4,'분류 없음',null,'X','X'),
        (5,'유지',1,'실제 정보','상세 설명');
    `);
    const migration = await readFile(new URL("../supabase/migrations/20270101010000_clear_non_liquid_placeholder_values.sql", import.meta.url), "utf8");
    await db.exec(migration);
    await db.exec(migration);
    const result = await db.query("select id, liquid_type, liquid_flavor from public.items order by id");
    assert.deepEqual(result.rows, [
      { id: 1, liquid_type: null, liquid_flavor: null },
      { id: 2, liquid_type: "X", liquid_flavor: "테스트" },
      { id: 3, liquid_type: "실제 정보", liquid_flavor: null },
      { id: 4, liquid_type: "X", liquid_flavor: "X" },
      { id: 5, liquid_type: "실제 정보", liquid_flavor: "상세 설명" },
    ]);
    const backup = await db.query("select item_id, liquid_type, liquid_flavor from public.non_liquid_placeholder_cleanup_backup_20270101 order by item_id");
    assert.deepEqual(backup.rows, [
      { item_id: 1, liquid_type: "X", liquid_flavor: "예약상품" },
      { item_id: 3, liquid_type: "실제 정보", liquid_flavor: "테스트" },
    ]);
  } finally { await db.close(); }
});
