"use client";

import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import Button from "@/app/_components/Button";
import { Dropdown } from "@/app/_components/Dropdown";
import { getAllItemsForBulk } from "@/app/_domains/_item/_services/itemBulkService";
import { createItems } from "@/app/_domains/_item/_services/itemService";
import type {
  ItemCategoryType,
  ItemType,
} from "@/app/_domains/_item/_types/item.types";
import toast from "react-hot-toast";

type Values = {
  categoryId: string;
  itemCode: string;
  itemName: string;
  sellingPrice: string;
  liquidType: string;
  liquidFlavor: string;
  note: string;
};
type Field = keyof Values;
type Draft = { id: string; values: Values; sourceId: string };

const fields: { key: Field; label: string }[] = [
  { key: "categoryId", label: "품목 종류" },
  { key: "itemCode", label: "품목 코드" },
  { key: "itemName", label: "품목 명" },
  { key: "sellingPrice", label: "매출단가" },
  { key: "liquidType", label: "액상 종류" },
  { key: "liquidFlavor", label: "액상 맛" },
  { key: "note", label: "비고" },
];
const makeDraft = (): Draft => ({
  id: crypto.randomUUID(),
  sourceId: "",
  values: {
    categoryId: "",
    itemCode: "",
    itemName: "",
    sellingPrice: "",
    liquidType: "",
    liquidFlavor: "",
    note: "",
  },
});
const itemValues = (item: ItemType): Values => ({
  categoryId: item.category_id ? String(item.category_id) : "",
  itemCode: item.item_code,
  itemName: item.item_name,
  sellingPrice: item.selling_price == null ? "" : String(item.selling_price),
  liquidType: item.liquid_type ?? "",
  liquidFlavor: item.liquid_flavor ?? "",
  note: item.note ?? "",
});
const inputClass =
  "w-full rounded-lg border border-brand-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-300";
const placeholders: Partial<Record<Field, string>> = {
  itemCode: "ex) P001",
  itemName: "품목 명을 입력하세요",
  sellingPrice: "0",
  liquidType: "ex) 폐쇄형",
  liquidFlavor: "ex) 민트",
  note: "비고를 입력하세요",
};
const liquidPricingLabels: Record<string, string> = {
  mtl_event: "입호흡 · 이벤트",
  mtl_basic: "입호흡 · 기본",
  dtl_event: "폐호흡 · 이벤트",
  dtl_basic: "폐호흡 · 기본",
};

export default function ItemMultiCreateModal({
  categories,
  onCancel,
  onSaved,
}: {
  categories: ItemCategoryType[];
  onCancel: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const [drafts, setDrafts] = useState<Draft[]>(() => [makeDraft()]);
  const [activeId, setActiveId] = useState(() => drafts[0].id);
  const [keyword, setKeyword] = useState("");
  const [categorySearch, setCategorySearch] = useState("");
  const [selectedFields, setSelectedFields] = useState<Field[]>([]);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [error, setError] = useState("");
  const itemsQuery = useQuery({
    queryKey: ["item-create-reference"],
    queryFn: getAllItemsForBulk,
  });
  const active = drafts.find((draft) => draft.id === activeId) ?? drafts[0];
  const category = categories.find(
    (entry) => String(entry.id) === active.values.categoryId,
  );
  const source = itemsQuery.data?.find(
    (item) => String(item.id) === active.sourceId,
  );
  const sourceValues = source ? itemValues(source) : null;
  const sourceIsLiquid = categories.some(
    (entry) => String(entry.id) === sourceValues?.categoryId && entry.is_liquid_category,
  );
  const sourceFields = fields.filter(
    ({ key }) => sourceIsLiquid || (key !== "liquidType" && key !== "liquidFlavor"),
  );
  const matches = useMemo(() => {
    const query = keyword.trim().toLocaleLowerCase("ko-KR");
    if (!query) return [];
    return (itemsQuery.data ?? []).filter((item) =>
      `${item.item_name} ${item.item_code}`
        .toLocaleLowerCase("ko-KR")
        .includes(query),
    );
  }, [itemsQuery.data, keyword]);
  const updateActive = (change: Partial<Values>) =>
    setDrafts((current) =>
      current.map((draft) =>
        draft.id === active.id
          ? { ...draft, values: { ...draft.values, ...change } }
          : draft,
      ),
    );
  const chooseSource = (item: ItemType) => {
    setDrafts((current) =>
      current.map((draft) =>
        draft.id === active.id
          ? { ...draft, sourceId: String(item.id) }
          : draft,
      ),
    );
    setKeyword("");
    setSelectedFields([]);
  };
  const copyFields = (keys: Field[]) => {
    if (!sourceValues) return;
    const targetCategoryId = keys.includes("categoryId")
      ? sourceValues.categoryId
      : active.values.categoryId;
    const targetIsLiquid = categories.some(
      (entry) =>
        String(entry.id) === targetCategoryId && entry.is_liquid_category,
    );
    if (
      !targetIsLiquid &&
      keys.some(
        (key) =>
          (key === "liquidType" || key === "liquidFlavor") && sourceValues[key],
      )
    ) {
      setError(
        "액상 종류와 맛을 가져오려면 품목 종류를 액상으로 선택해 주세요.",
      );
      return;
    }
    setError("");
    const updates: Partial<Values> = {};
    for (const key of keys) updates[key] = sourceValues[key];
    updateActive(updates);
  };
  const save = async () => {
    if (savingRef.current) return;
    setError("");
    for (const [index, draft] of drafts.entries()) {
      const values = draft.values;
      let message = "";
      if (!values.itemCode.trim()) message = "품목 코드를 입력하세요.";
      else if (!values.itemName.trim()) message = "품목 명을 입력하세요.";
      else if (
        values.itemCode.trim().length > 100 ||
        values.itemName.trim().length > 200 ||
        values.liquidType.trim().length > 100 ||
        values.liquidFlavor.trim().length > 100 ||
        values.note.trim().length > 500
      )
        message = "입력 가능한 글자 수를 초과했습니다.";
      else if (
        values.sellingPrice.trim() &&
        !Number.isFinite(Number(values.sellingPrice))
      )
        message = "매출단가를 확인해 주세요.";
      if (message) {
        setActiveId(draft.id);
        setError(`${index + 1}번 품목: ${message}`);
        return;
      }
    }
    const names = drafts.map((draft) =>
      draft.values.itemName.normalize("NFC").trim(),
    );
    if (new Set(names).size !== names.length) {
      setError("추가할 품목 중 같은 품목명이 있습니다.");
      return;
    }
    try {
      savingRef.current = true;
      setSaving(true);
      await createItems(
        drafts.map(({ values }) => {
          const isLiquid = categories.some(
            (entry) =>
              String(entry.id) === values.categoryId &&
              entry.is_liquid_category,
          );
          return {
            categoryId: values.categoryId || null,
            itemCode: values.itemCode,
            itemName: values.itemName,
            sellingPrice: values.sellingPrice.trim()
              ? Number(values.sellingPrice)
              : null,
            liquidType: isLiquid ? values.liquidType : "",
            liquidFlavor: isLiquid ? values.liquidFlavor : "",
            note: values.note,
          };
        }),
      );
      toast.success(`${drafts.length}개 품목이 추가되었습니다.`);
      await onSaved();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "품목 저장에 실패했습니다.",
      );
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };
  return (
    <div className="flex max-h-[82vh] min-h-0 flex-col gap-4">
      <h2 className="text-base font-semibold text-gray-900">품목 추가</h2>
      <fieldset disabled={saving} className="flex min-h-0 flex-col gap-4">
        <div className="flex max-h-28 flex-wrap items-center gap-2 overflow-y-auto">
          {drafts.map((draft, index) => (
            <Button
              key={draft.id}
              type="button"
              size="sm"
              variant={draft.id === active.id ? "primary" : "secondary"}
              onClick={() => {
                setActiveId(draft.id);
                setKeyword("");
                setSelectedFields([]);
              }}
            >
              {index + 1}. {draft.values.itemName.trim() || "새 품목"}
            </Button>
          ))}
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => {
              const draft = makeDraft();
              setDrafts((current) => [...current, draft]);
              setActiveId(draft.id);
              setKeyword("");
              setSelectedFields([]);
            }}
          >
            품목 추가
          </Button>
          {drafts.length > 1 && (
            <Button
              type="button"
              size="sm"
              variant="gray"
              onClick={() => {
                const next = drafts.filter((draft) => draft.id !== active.id);
                setDrafts(next);
                setActiveId(next[0].id);
                setKeyword("");
                setSelectedFields([]);
              }}
            >
              선택 품목 삭제
            </Button>
          )}
        </div>
        <div className="grid min-h-0 gap-4 overflow-y-auto lg:grid-cols-2">
          <section className="space-y-3 rounded-xl border border-gray-200 bg-white p-4">
            <h3 className="text-sm font-semibold text-gray-900">
              새 품목 정보
            </h3>
            <div className="flex flex-col gap-1">
              <label className="text-sm font-medium text-gray-700">
                품목 종류
              </label>
              <Dropdown searchable controlledValue={active.values.categoryId}>
                <Dropdown.SearchTrigger
                  label="품목 종류"
                  displayValue={category?.name ?? "선택 안 함"}
                  searchValue={categorySearch}
                  onSearchChange={setCategorySearch}
                />
                <Dropdown.Content emptyLabel="검색 결과가 없습니다.">
                  {[{ id: "", name: "선택 안 함" }, ...categories].filter((entry) => entry.name.toLocaleLowerCase("ko-KR").includes(categorySearch.trim().toLocaleLowerCase("ko-KR"))).map(
                    (entry) => (
                      <Dropdown.Item
                        key={entry.id}
                        option={{ value: String(entry.id), label: entry.name }}
                        onSelect={(option) => {
                          const categoryId = String(option.value);
                          const isLiquid = categories.some(
                            (candidate) =>
                              String(candidate.id) === categoryId &&
                              candidate.is_liquid_category,
                          );
                          updateActive(
                            isLiquid
                              ? { categoryId }
                              : {
                                  categoryId,
                                  liquidType: "",
                                  liquidFlavor: "",
                                },
                          );
                        }}
                      />
                    ),
                  )}
                </Dropdown.Content>
              </Dropdown>
              {category?.is_liquid_category && (
                <div className="mt-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-700">
                  금액 자동 적용:{" "}
                  <span className="font-semibold text-brand-700">
                    {liquidPricingLabels[category.liquid_sale_kind ?? ""] ??
                      "적용 안 함"}
                  </span>
                </div>
              )}
            </div>
            {fields
              .filter(
                ({ key }) =>
                  key !== "categoryId" &&
                  (category?.is_liquid_category ||
                    (key !== "liquidType" && key !== "liquidFlavor")),
              )
              .map(({ key, label }) => (
                <label
                  key={key}
                  className="flex flex-col gap-1 text-sm font-medium text-gray-700"
                >
                  <span>
                    {label}
                    {(key === "itemCode" || key === "itemName") && (
                      <span className="text-rose-500"> *</span>
                    )}
                  </span>
                  {key === "note" ? (
                    <textarea
                      className={`${inputClass} resize-none`}
                      rows={2}
                      placeholder={placeholders[key]}
                      value={active.values[key]}
                      onChange={(event) =>
                        updateActive({ [key]: event.target.value })
                      }
                    />
                  ) : (
                    <input
                      className={inputClass}
                      type={key === "sellingPrice" ? "number" : "text"}
                      placeholder={placeholders[key]}
                      value={active.values[key]}
                      onChange={(event) =>
                        updateActive({ [key]: event.target.value })
                      }
                    />
                  )}
                </label>
              ))}
          </section>
          <section className="space-y-3 rounded-xl border border-gray-200 bg-gray-50/70 p-4">
            <h3 className="text-sm font-semibold text-gray-900">
              기존 품목 비교
            </h3>
            <label className="relative block">
              <span className="sr-only">기존 품목 검색</span>
              <svg
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="m21 21-4.35-4.35m2.1-5.4a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Z"
                />
              </svg>
              <input
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
                placeholder="품목명 또는 품목 코드 검색"
                className="w-full rounded-lg border border-gray-300 bg-white py-2.5 pl-9 pr-10 text-sm font-medium text-gray-900 shadow-sm outline-none transition placeholder:font-normal placeholder:text-gray-500 hover:border-brand-300 focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
              />
              {keyword && (
                <button
                  type="button"
                  aria-label="검색어 지우기"
                  onClick={() => setKeyword("")}
                  className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-gray-100 text-base font-medium text-gray-500 hover:bg-gray-200"
                >
                  ×
                </button>
              )}
            </label>
            {itemsQuery.isPending && (
              <p className="text-sm text-gray-500">품목을 불러오는 중...</p>
            )}
            {itemsQuery.isError && (
              <p className="text-sm text-rose-600">
                품목을 불러오지 못했습니다.{" "}
                <button
                  type="button"
                  className="underline"
                  onClick={() => void itemsQuery.refetch()}
                >
                  다시 시도
                </button>
              </p>
            )}
            {keyword.trim() && (
              <div className="max-h-40 overflow-y-auto rounded-lg border border-gray-200 bg-white">
                {matches.length ? (
                  matches.slice(0, 30).map((item) => (
                    <button
                      type="button"
                      key={item.id}
                      onClick={() => chooseSource(item)}
                      className="block w-full border-b border-gray-100 px-3 py-2 text-left text-sm hover:bg-gray-50"
                    >
                      {item.item_name}{" "}
                      <span className="text-gray-500">({item.item_code})</span>
                    </button>
                  ))
                ) : (
                  <p className="px-3 py-2 text-sm text-gray-500">
                    검색 결과가 없습니다.
                  </p>
                )}
                {matches.length > 30 && (
                  <p className="px-3 py-2 text-xs text-gray-500">
                    검색 결과가 많아 30개만 표시합니다.
                    <br />
                    검색어를 더 입력해 주세요.
                  </p>
                )}
              </div>
            )}
            {source && sourceValues ? (
              <>
                <p className="text-sm font-semibold text-gray-900">
                  선택한 품목: {source.item_name}
                </p>
                <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
                {sourceFields.map(({ key, label }) => (
                    <label
                      key={key}
                      className="grid grid-cols-[auto_88px_minmax(0,1fr)] items-start gap-2 border-b border-gray-100 px-3 py-2 text-sm last:border-b-0"
                    >
                      <input
                        type="checkbox"
                        className="mt-1 h-4 w-4 cursor-pointer accent-brand-500"
                        checked={selectedFields.includes(key)}
                        onChange={(event) =>
                          setSelectedFields((current) =>
                            event.target.checked
                              ? [...current, key]
                              : current.filter((field) => field !== key),
                          )
                        }
                      />
                      <span className="text-gray-500">{label}</span>
                      <span className="min-w-0 whitespace-pre-wrap break-words text-gray-900">
                        {key === "categoryId"
                          ? (categories.find(
                              (entry) =>
                                String(entry.id) === sourceValues.categoryId,
                            )?.name ?? "선택 안 함")
                          : sourceValues[key] || "-"}
                      </span>
                    </label>
                  ))}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                  onClick={() => copyFields(sourceFields.map((field) => field.key))}
                  >
                    전체 가져오기
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={!selectedFields.length}
                    onClick={() => copyFields(selectedFields)}
                  >
                    선택 항목 가져오기
                  </Button>
                </div>
              </>
            ) : (
              <p className="text-sm text-gray-500">
                비교할 품목을 검색해 선택하세요.
              </p>
            )}
          </section>
        </div>
      </fieldset>
      {error && (
        <p role="alert" className="whitespace-pre-line text-sm text-rose-600">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2 border-t border-gray-100 pt-2">
        <Button
          type="button"
          variant="gray"
          size="sm"
          disabled={saving}
          onClick={onCancel}
        >
          취소
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={saving}
          onClick={() => void save()}
        >
          {saving ? "저장 중..." : "추가"}
        </Button>
      </div>
    </div>
  );
}
