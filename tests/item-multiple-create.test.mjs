import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const source = await readFile(new URL("../src/app/_domains/_item/_services/itemService.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const nativeRequire = createRequire(import.meta.url);

function service(existing = []) {
  const inserted = [];
  const saved = [];
  const client = { from: () => ({
    select: () => ({ ilike: (_field, name) => {
      const result = { data: existing.filter((item) => item.item_name.toLowerCase() === name.toLowerCase()), error: null };
      return { then: (resolve, reject) => Promise.resolve(result).then(resolve, reject), neq: async () => result };
    } }),
    insert: async (rows) => { inserted.push(rows); return { error: null }; },
  }), rpc: async (_name, args) => { saved.push(args.p_items); return { data: args.p_items.length, error: null }; } };
  const mockModule = { exports: {} };
  const requireMock = (name) => name === "@/libs/supabaseClient" ? { __esModule: true, default: client } : name.startsWith("@/") ? {} : nativeRequire(name);
  vm.runInNewContext(compiled, { module: mockModule, exports: mockModule.exports, require: requireMock, console });
  return { createItem: mockModule.exports.createItem, createItems: mockModule.exports.createItems, updateItem: mockModule.exports.updateItem, updateItemsInBulk: mockModule.exports.updateItemsInBulk, inserted, saved };
}
const item = (itemName, itemCode = "SAME") => ({ categoryId: null, itemCode, itemName, sellingPrice: null, liquidType: "", liquidFlavor: "", note: "" });

test("여러 품목의 같은 코드를 허용하고 한 번에 저장한다", async () => {
  const { createItems, inserted } = service();
  await createItems([item("품목 하나"), item("품목 둘")]);
  assert.equal(inserted.length, 1);
  assert.deepEqual(Array.from(inserted[0], (row) => row.item_code), ["SAME", "SAME"]);
  assert.deepEqual(Array.from(inserted[0], (row) => row.item_name), ["품목 하나", "품목 둘"]);
});

test("등록할 품목명 또는 기존 품목명이 중복되면 저장하지 않는다", async () => {
  const { createItems, inserted } = service([{ item_name: "기존 품목" }]);
  await assert.rejects(createItems([item("같은 이름"), item("같은 이름")]), /같은 품목명/);
  await assert.rejects(createItems([item("새 품목"), item("기존 품목")]), /이미 등록된 품목명/);
  assert.equal(inserted.length, 0);
});

test("품목 추가와 수정에서 빈 매출단가는 0원으로 저장하고 입력 금액은 유지한다", async () => {
  const { createItem, createItems, updateItem, updateItemsInBulk, inserted, saved } = service();
  await createItem(item("단일 추가"));
  await createItems([item("여러 추가"), { ...item("금액 입력"), sellingPrice: 15000 }]);
  await updateItem("item-1", { ...item("단일 수정"), isUse: true });
  await updateItemsInBulk([{ ...item("일괄 수정"), id: "item-2", isUse: true }]);
  assert.equal(inserted[0].selling_price, 0);
  assert.equal(inserted[1][0].selling_price, 0);
  assert.equal(inserted[1][1].selling_price, 15000);
  assert.equal(saved[0][0].selling_price, 0);
  assert.equal(saved[1][0].selling_price, 0);
});
