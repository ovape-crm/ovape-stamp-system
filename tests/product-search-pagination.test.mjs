import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

test("상품 검색은 천 건 이후 품목도 모두 불러온다", async () => {
  const source = await readFile(new URL("../src/app/_domains/_item/_services/productSearchService.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const rows = Array.from({ length: 2001 }, (_, index) => ({ id: String(index), item_name: `품목 ${index}`, item_categories: null }));
  const ranges = [];
  const client = { from: (table) => table === "items" ? {
    select: () => ({ order() { return this; }, range: async (start, end) => { ranges.push([start, end]); return { data: rows.slice(start, end + 1), error: null }; } }),
  } : { select: async () => ({ data: [], error: null }) } };
  const mockModule = { exports: {} };
  vm.runInNewContext(compiled, { module: mockModule, exports: mockModule.exports, require: (name) => name === "@/libs/supabaseClient" ? { __esModule: true, default: client } : { getInventoryQuantitiesByItemId: async () => new Map() } });
  const result = await mockModule.exports.getProductSearchItems();
  assert.equal(result.length, 2001);
  assert.equal(result[2000].id, "2000");
  assert.deepEqual(ranges, [[0, 999], [1000, 1999], [2000, 2999]]);
});
