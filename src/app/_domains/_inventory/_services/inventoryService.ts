import supabase from "@/libs/supabaseClient";
import type {
  InventoryEntry,
  InventoryItem,
  InventoryMovement,
  InventoryTrackingSettings,
  InventorySupplier,
  PurchaseAdjustmentCategory,
  PurchaseAdjustmentKind,
  PurchaseOrderAdjustment,
  PurchaseOrder,
} from "../_types/inventory.types";

export const inventoryKeys = {
  all: ["inventory"] as const,
  overview: ["inventory", "overview"] as const,
  movements: ["inventory", "movements"] as const,
  movementSummarySettings: ["inventory", "movement-summary-settings"] as const,
  valuation: ["inventory", "valuation"] as const,
  suppliers: ["inventory", "suppliers"] as const,
  purchaseOrders: ["inventory", "purchase-orders"] as const,
  purchaseAdjustmentCategories: [
    "inventory",
    "purchase-adjustment-categories",
  ] as const,
};

export const normalizeInventoryItemName = (value: string) =>
  value.normalize("NFC").trim();

async function getAllOverviewItems() {
  const items: { id: number; item_name: string; item_code: string; is_use: boolean; item_categories: { name: string } | { name: string }[] | null }[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await supabase.from("items")
      .select("id, item_name, item_code, is_use, item_categories(name)")
      .order("id").range(offset, offset + 999);
    if (error) throw error;
    items.push(...(data ?? []));
    if ((data ?? []).length < 1000) return items;
  }
}

async function getAllOverviewBalances() {
  const balances: { item_name: string; quantity: number; updated_at: string }[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await supabase.from("inventory_balances")
      .select("item_name, quantity, updated_at").order("item_name")
      .range(offset, offset + 999);
    if (error) throw error;
    balances.push(...(data ?? []));
    if ((data ?? []).length < 1000) return balances;
  }
}

async function getHistoricalRepairBalanceNames() {
  const names = new Set<string>();
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await supabase
      .from("inventory_movements")
      .select("item_name")
      .eq("reference_type", "historical_sheet_import_repair")
      .order("id")
      .range(offset, offset + 999);
    if (error) throw error;
    for (const movement of data ?? []) names.add(normalizeInventoryItemName(movement.item_name));
    if ((data ?? []).length < 1000) return names;
  }
}

export type InventoryRenewalUnlinkedBalance = {
  itemName: string;
  quantity: number;
  updatedAt: string | null;
};

export const getRenewalInventoryOverview = async (): Promise<{
  items: InventoryItem[];
  unlinkedBalances: InventoryRenewalUnlinkedBalance[];
  links: { legacyItemName: string; itemId: number }[];
}> => {
  const [itemRows, balanceRows, linksResult, categoryPoliciesResult, itemPoliciesResult] = await Promise.all([
    getAllOverviewItems(),
    getAllOverviewBalances(),
    supabase.from("inventory_renewal_item_links").select("legacy_item_name,item_id"),
    supabase.from("inventory_category_policies").select("category_name"),
    supabase.from("inventory_item_policies").select("item_name,tracking_mode"),
  ]);
  // 마이그레이션 적용 전에도 이름이 같은 재고는 리뉴얼 화면에서 검토할 수 있다.
  // 연결표 저장만 마이그레이션 적용 뒤에 가능하다.
  const linkRows = linksResult.error ? [] : linksResult.data ?? [];
  if (categoryPoliciesResult.error) throw categoryPoliciesResult.error;
  if (itemPoliciesResult.error) throw itemPoliciesResult.error;

  const itemsByName = new Map(itemRows.map((item) => [normalizeInventoryItemName(item.item_name), item]));
  const itemsById = new Map(itemRows.map((item) => [Number(item.id), item]));
  const links = new Map(linkRows.map((link) => [normalizeInventoryItemName(link.legacy_item_name), Number(link.item_id)]));
  const balancesByItemId = new Map<number, { quantity: number; updatedAt: string | null }>();
  const unlinkedBalances: InventoryRenewalUnlinkedBalance[] = [];
  for (const balance of balanceRows) {
    // 수량이 0인 과거 이력·보정 행은 현재 재고가 아니므로 연결 대상으로 만들지 않는다.
    if (Number(balance.quantity) === 0) continue;
    const name = normalizeInventoryItemName(balance.item_name);
    const item = itemsByName.get(name) ?? itemsById.get(links.get(name) ?? -1);
    if (!item) {
      unlinkedBalances.push({ itemName: balance.item_name, quantity: Number(balance.quantity), updatedAt: balance.updated_at });
      continue;
    }
    const current = balancesByItemId.get(Number(item.id)) ?? { quantity: 0, updatedAt: null };
    balancesByItemId.set(Number(item.id), {
      quantity: current.quantity + Number(balance.quantity),
      updatedAt: !current.updatedAt || new Date(balance.updated_at).getTime() > new Date(current.updatedAt).getTime() ? balance.updated_at : current.updatedAt,
    });
  }
  const untrackedCategories = new Set((categoryPoliciesResult.data ?? []).map((row) => row.category_name));
  const itemModes = new Map((itemPoliciesResult.data ?? []).map((row) => [normalizeInventoryItemName(row.item_name), row.tracking_mode as "tracked" | "untracked"]));
  return {
    items: itemRows.map((item) => {
      const category = Array.isArray(item.item_categories) ? item.item_categories[0] : item.item_categories;
      const mode: InventoryItem["tracking_mode"] = itemModes.get(normalizeInventoryItemName(item.item_name)) ?? "inherit";
      const balance = balancesByItemId.get(Number(item.id));
      return { item_id: Number(item.id), item_name: normalizeInventoryItemName(item.item_name), item_code: item.item_code, category_name: category?.name ?? null, quantity: balance?.quantity ?? 0, updated_at: balance?.updatedAt ?? null, is_tracked: mode === "tracked" || (mode === "inherit" && !untrackedCategories.has(category?.name ?? "")), tracking_mode: mode, is_use: item.is_use };
    }),
    unlinkedBalances,
    links: linkRows.map((link) => ({
      legacyItemName: normalizeInventoryItemName(link.legacy_item_name),
      itemId: Number(link.item_id),
    })),
  };
};

export const saveRenewalInventoryItemLink = async (legacyItemName: string, itemId: number) => {
  const { error } = await supabase.from("inventory_renewal_item_links").upsert({
    legacy_item_name: normalizeInventoryItemName(legacyItemName), item_id: itemId,
    updated_by: (await supabase.auth.getUser()).data.user?.id,
  });
  if (error) throw error;
};

export type DefectiveInventoryHold = {
  id: string;
  itemName: string;
  quantity: number;
  status: "held" | "after_service" | "returned" | "scrapped";
  customerName: string | null;
  createdAt: string;
};

export type DefectiveReturnItemOption = { id: string; itemId: string | null; itemName: string; quantity: number };

export const getDefectiveReturnItemOptions = async (customerId: string): Promise<DefectiveReturnItemOption[]> => {
  if (!customerId) return [];
  const { data, error } = await supabase.from("defective_inventory_holds")
    .select("id,item_id,item_name,quantity")
    .eq("customer_id", customerId).eq("status", "held").is("after_service_id", null)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []).map((hold) => ({ id: String(hold.id), itemId: hold.item_id == null ? null : String(hold.item_id), itemName: String(hold.item_name), quantity: Number(hold.quantity) }));
};

export type SupplierRefundSettlement = {
  id: string;
  itemName: string;
  quantity: number;
  supplierName: string | null;
  settlementType: "supplier_credit" | "bank_refund";
  amount: number;
  note: string | null;
  createdAt: string;
};

export const getDefectiveInventoryHolds = async (): Promise<DefectiveInventoryHold[]> => {
  const { data, error } = await supabase
    .from("defective_inventory_holds")
    .select("id,item_name,quantity,status,created_at,customers!defective_inventory_holds_customer_id_fkey(name)")
    .in("status", ["held", "after_service"])
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []).map((hold) => {
    const customer = Array.isArray(hold.customers) ? hold.customers[0] : hold.customers;
    return {
      id: String(hold.id), itemName: String(hold.item_name), quantity: Number(hold.quantity),
      status: hold.status as DefectiveInventoryHold["status"],
      customerName: customer?.name == null ? null : String(customer.name), createdAt: String(hold.created_at),
    };
  });
};

// 기존 매입 정산과 분리된 도매처 반품 환불 이력이다. 매입 원장 금액을
// 변경하지 않아 확정된 과거 정산과 현금 흐름을 안전하게 보존한다.
export const getSupplierRefundSettlements = async (): Promise<SupplierRefundSettlement[]> => {
  const { data, error } = await supabase
    .from("supplier_refund_settlements")
    .select("id,settlement_type,amount,note,created_at,defective_inventory_holds(item_name,quantity),inventory_suppliers(name)")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []).map((settlement) => {
    const hold = Array.isArray(settlement.defective_inventory_holds)
      ? settlement.defective_inventory_holds[0]
      : settlement.defective_inventory_holds;
    const supplier = Array.isArray(settlement.inventory_suppliers)
      ? settlement.inventory_suppliers[0]
      : settlement.inventory_suppliers;
    return {
      id: String(settlement.id), itemName: String(hold?.item_name ?? "품목 정보 없음"),
      quantity: Number(hold?.quantity ?? 0), supplierName: supplier?.name == null ? null : String(supplier.name),
      settlementType: settlement.settlement_type as SupplierRefundSettlement["settlementType"],
      amount: Number(settlement.amount), note: settlement.note == null ? null : String(settlement.note), createdAt: String(settlement.created_at),
    };
  });
};

export const getInventoryOverview = async (): Promise<{
  initializedAt: string | null;
  items: InventoryItem[];
}> => {
  const [
    settingsResult,
    itemRows,
    balanceRows,
    historicalRepairNames,
    categoryPoliciesResult,
    itemPoliciesResult,
  ] = await Promise.all([
    supabase
      .from("inventory_settings")
      .select("initialized_at")
      .eq("id", true)
      .single(),
    getAllOverviewItems(),
    getAllOverviewBalances(),
    getHistoricalRepairBalanceNames(),
    supabase.from("inventory_category_policies").select("category_name"),
    supabase.from("inventory_item_policies").select("item_name, tracking_mode"),
  ]);

  if (settingsResult.error) throw settingsResult.error;
  if (categoryPoliciesResult.error) throw categoryPoliciesResult.error;
  if (itemPoliciesResult.error) throw itemPoliciesResult.error;

  const untrackedCategories = new Set(
    (categoryPoliciesResult.data ?? []).map((row) => row.category_name),
  );
  const itemModes = new Map(
    (itemPoliciesResult.data ?? []).map((row) => [
      normalizeInventoryItemName(row.item_name),
      row.tracking_mode as "tracked" | "untracked",
    ]),
  );

  const balances = new Map(
    balanceRows.map((balance) => [
      normalizeInventoryItemName(balance.item_name),
      balance,
    ]),
  );

  const items: InventoryItem[] = itemRows.map((item) => {
    const itemName = normalizeInventoryItemName(item.item_name);
    const balance = balances.get(itemName);
    const category = Array.isArray(item.item_categories)
      ? item.item_categories[0]
      : item.item_categories;
    balances.delete(itemName);
    const trackingMode: InventoryItem["tracking_mode"] =
      itemModes.get(itemName) ?? "inherit";
    const isTracked =
      trackingMode === "tracked" ||
      (trackingMode === "inherit" &&
        !untrackedCategories.has(category?.name ?? ""));
    return {
      item_id: item.id,
      item_name: itemName,
      item_code: item.item_code,
      category_name: category?.name ?? null,
      quantity: balance?.quantity ?? 0,
      updated_at: balance?.updated_at ?? null,
      is_tracked: isTracked,
      tracking_mode: trackingMode,
      is_use: item.is_use,
    };
  });

  // 품목에 연결되지 않은 과거 시트 보정 잔액 중 0인 항목은 표시하지 않는다.
  // 실제 잔량이 남은 항목은 확인할 수 있도록 그대로 표시한다.
  for (const balance of balances.values()) {
    const isHistoricalRepair = historicalRepairNames.has(normalizeInventoryItemName(balance.item_name));
    const isHistoricalRepairTimestamp = balance.updated_at &&
      Math.floor(new Date(balance.updated_at).getTime() / 1000) ===
        Math.floor(new Date("2026-10-02T14:34:06+09:00").getTime() / 1000);
    if (Number(balance.quantity) === 0 && (isHistoricalRepair || isHistoricalRepairTimestamp)) continue;
    items.push({
      item_id: null,
      item_name: balance.item_name,
      item_code: "",
      category_name: null,
      quantity: balance.quantity,
      updated_at: balance.updated_at,
      is_tracked: true,
      tracking_mode: "inherit",
      is_use: false,
    });
  }

  return { initializedAt: settingsResult.data.initialized_at, items };
};

export type InventoryStockSnapshot = {
  itemName: string;
  quantity: number;
  lastMovementAt: string | null;
};

/**
 * 과거 재고 스냅샷은 품목명을 보존한다. 현재 품목명 또는 자동 생성된 과거명
 * 연결을 통해 현재 품목 ID에 합산해, 이름 변경 뒤에도 기준일 재고가 끊기지
 * 않도록 한다.
 */
export const aggregateInventorySnapshotsByItemId = (
  snapshots: InventoryStockSnapshot[],
  items: Pick<InventoryItem, "item_id" | "item_name">[],
  links: { legacyItemName: string; itemId: number }[],
) => {
  const currentItemIdsByName = new Map(
    items
      .filter((item): item is InventoryItem & { item_id: number } => item.item_id != null)
      .map((item) => [normalizeInventoryItemName(item.item_name), item.item_id]),
  );
  const linkedItemIdsByLegacyName = new Map(
    links.map((link) => [normalizeInventoryItemName(link.legacyItemName), link.itemId]),
  );
  const snapshotsByItemId = new Map<number, {
    quantity: number;
    lastMovementAt: string | null;
  }>();

  for (const snapshot of snapshots) {
    const itemId = currentItemIdsByName.get(snapshot.itemName) ??
      linkedItemIdsByLegacyName.get(snapshot.itemName);
    if (itemId == null) continue;
    const current = snapshotsByItemId.get(itemId);
    snapshotsByItemId.set(itemId, {
      quantity: (current?.quantity ?? 0) + snapshot.quantity,
      lastMovementAt: !current?.lastMovementAt ||
          (snapshot.lastMovementAt != null &&
            new Date(snapshot.lastMovementAt).getTime() >
              new Date(current.lastMovementAt).getTime())
        ? snapshot.lastMovementAt
        : current.lastMovementAt,
    });
  }

  return snapshotsByItemId;
};

// 기준일 다음 날부터 현재까지의 변동을 현재 잔액에서 빼서, 기준일 마감 재고를 가져온다.
export const getInventoryStockAsOf = async (
  asOfDate: string,
): Promise<InventoryStockSnapshot[]> => {
  const { data, error } = await supabase.rpc("get_inventory_stock_as_of", {
    p_as_of_date: asOfDate,
  });
  if (error) throw error;
  return (data ?? []).map((row: {
    item_name: string;
    quantity: number | null;
    last_movement_at: string | null;
  }) => ({
    itemName: normalizeInventoryItemName(String(row.item_name)),
    quantity: Number(row.quantity ?? 0),
    lastMovementAt:
      row.last_movement_at == null ? null : String(row.last_movement_at),
  }));
};

export type InventoryValuation = {
  totalCost: number;
  layerQuantity: number;
  pendingQuantity: number;
  items: Array<{
    itemId: number | null;
    itemName: string;
    layerQuantity: number;
    confirmedQuantity: number;
    pendingQuantity: number;
    totalCost: number;
  }>;
};

export type InventoryCostLayerCandidate = {
  id: string;
  itemId: number | null;
  itemName: string;
  itemCode: string;
  sourceItemName: string;
  remainingQuantity: number;
  unitCost: number | null;
  costStatus: "confirmed" | "pending";
  eventAt: string;
  eventType: string;
  referenceType: string;
};

type CostLayerItem = { id: number; item_name: string; item_code: string };

const getCostLayerItemResolver = async () => {
  const [itemRows, linksResult] = await Promise.all([
    getAllOverviewItems(),
    supabase.from("inventory_renewal_item_links").select("legacy_item_name,item_id"),
  ]);
  const itemsById = new Map<number, CostLayerItem>(
    itemRows.map((item) => [Number(item.id), item]),
  );
  const itemIdByCurrentName = new Map(
    itemRows.map((item) => [normalizeInventoryItemName(item.item_name), Number(item.id)]),
  );
  const linkedItemIdByLegacyName = new Map(
    (linksResult.error ? [] : linksResult.data ?? []).map((link) => [
      normalizeInventoryItemName(link.legacy_item_name),
      Number(link.item_id),
    ]),
  );

  return (layer: { item_id: number | null; item_name: string }) => {
    const sourceItemName = normalizeInventoryItemName(layer.item_name);
    const itemId =
      layer.item_id == null
        ? linkedItemIdByLegacyName.get(sourceItemName) ?? itemIdByCurrentName.get(sourceItemName) ?? null
        : Number(layer.item_id);
    const item = itemId == null ? undefined : itemsById.get(itemId);
    return {
      itemId,
      itemName: item ? normalizeInventoryItemName(item.item_name) : sourceItemName,
      itemCode: item?.item_code ?? "",
      sourceItemName,
    };
  };
};

// 마스터 전용 RLS가 적용된 FIFO 원가층 잔량으로 현재 보유 원가를 계산한다.
export const getCurrentInventoryValuation = async (): Promise<InventoryValuation> => {
  const [{ data, error }, resolveItem] = await Promise.all([
    supabase
      .from("inventory_cost_layers")
      .select("item_id,item_name,remaining_quantity,unit_cost,cost_status")
      .gt("remaining_quantity", 0),
    getCostLayerItemResolver(),
  ]);
  if (error) throw error;

  const values = new Map<string, InventoryValuation["items"][number]>();
  for (const layer of data ?? []) {
    const identity = resolveItem(layer);
    const key = identity.itemId == null ? `legacy:${identity.sourceItemName}` : `item:${identity.itemId}`;
    const current = values.get(key) ?? {
      itemId: identity.itemId,
      itemName: identity.itemName,
      layerQuantity: 0,
      confirmedQuantity: 0,
      pendingQuantity: 0,
      totalCost: 0,
    };
    const quantity = Number(layer.remaining_quantity ?? 0);
    current.layerQuantity += quantity;
    if (layer.unit_cost == null || layer.cost_status === "pending") {
      current.pendingQuantity += quantity;
    } else {
      current.confirmedQuantity += quantity;
      current.totalCost += quantity * Number(layer.unit_cost);
    }
    values.set(key, current);
  }
  const items = [...values.values()].sort((left, right) =>
    left.itemName.localeCompare(right.itemName, "ko-KR"),
  );
  return {
    totalCost: items.reduce((total, item) => total + item.totalCost, 0),
    layerQuantity: items.reduce((total, item) => total + item.layerQuantity, 0),
    pendingQuantity: items.reduce((total, item) => total + item.pendingQuantity, 0),
    items,
  };
};

export const getCurrentInventoryCostLayers = async (): Promise<InventoryCostLayerCandidate[]> => {
  const [{ data, error }, resolveItem] = await Promise.all([
    supabase
      .from("inventory_cost_layers")
      .select("id,item_id,item_name,remaining_quantity,unit_cost,cost_status,inventory_cost_events!inner(item_id,event_at,event_type,reference_type)")
      .gt("remaining_quantity", 0)
      .order("queue_sequence"),
    getCostLayerItemResolver(),
  ]);
  if (error) throw error;
  return (data ?? []).map((layer) => {
    const event = Array.isArray(layer.inventory_cost_events)
      ? layer.inventory_cost_events[0]
      : layer.inventory_cost_events;
    return {
      id: String(layer.id),
      ...resolveItem({ ...layer, item_id: layer.item_id ?? event?.item_id ?? null }),
      remainingQuantity: Number(layer.remaining_quantity),
      unitCost: layer.unit_cost == null ? null : Number(layer.unit_cost),
      costStatus: layer.cost_status as "confirmed" | "pending",
      eventAt: String(event?.event_at ?? ""),
      eventType: String(event?.event_type ?? ""),
      referenceType: String(event?.reference_type ?? ""),
    };
  });
};

export const addInventoryCostReconciliationLayer = async (values: {
  itemName: string;
  quantity: number;
  unitCost: number;
  eventDate: string;
  queuePosition: "front" | "back";
  note?: string;
}) => {
  const { error } = await supabase.rpc("add_inventory_cost_reconciliation_layer", {
    p_item_name: normalizeInventoryItemName(values.itemName),
    p_quantity: values.quantity,
    p_unit_cost: values.unitCost,
    p_event_at: `${values.eventDate}T00:00:00+09:00`,
    p_queue_position: values.queuePosition,
    p_note: values.note?.trim() || null,
  });
  if (error) throw error;
};

export const getInventoryPurchaseCostCandidates = async (itemName: string) => {
  const { data, error } = await supabase.rpc("get_inventory_purchase_cost_candidates", {
    p_item_name: normalizeInventoryItemName(itemName),
  });
  if (error) throw error;
  const candidates: Array<{ arrivedOn: string; unitCost: number; supplierName: string | null }> = (data ?? []).map((row: {
    arrived_on: string;
    unit_cost: number;
    supplier_name: string | null;
  }) => ({
    arrivedOn: String(row.arrived_on),
    unitCost: Number(row.unit_cost),
    supplierName: row.supplier_name == null ? null : String(row.supplier_name),
  }));

  return [...new Map(candidates.map((candidate) => [
    `${candidate.arrivedOn}\u0000${candidate.unitCost}`,
    candidate,
  ])).values()];
};

export const consumeInventoryCostReconciliationLayer = async (values: {
  layerId: string;
  quantity: number;
  note?: string;
}) => {
  const { error } = await supabase.rpc("consume_inventory_cost_reconciliation_layer", {
    p_layer_id: values.layerId,
    p_quantity: values.quantity,
    p_note: values.note?.trim() || null,
  });
  if (error) throw error;
};

export const previewInventoryCostReassignment = async (values: {
  itemName: string;
  fromAt: string;
  note?: string;
}) => {
  const { data, error } = await supabase.rpc("preview_inventory_cost_reassignment", {
    p_item_name: normalizeInventoryItemName(values.itemName),
    p_from_at: `${values.fromAt}T00:00:00+09:00`,
    p_note: values.note?.trim() || null,
  });
  if (error) throw error;
  return String(data);
};

export const approveInventoryCostReassignment = async (runId: string) => {
  const { error } = await supabase.rpc("approve_inventory_cost_reassignment", {
    p_run_id: runId,
  });
  if (error) throw error;
};

export const applyInventoryCostReassignment = async (runId: string) => {
  const { error } = await supabase.rpc("apply_inventory_cost_reassignment", {
    p_run_id: runId,
  });
  if (error) throw error;
};

export type CostReviewAllocation = { source_layer_id: string; quantity: number; unit_cost: number | null };
export type CostReviewLine = {
  id: string; event_at: string; event_type: string; quantity: number;
  reference_type: string; reference_id: string; reference_line_key: string;
  cost_before: number | null; cost_after: number | null; protected_reason: string | null;
  before_allocations: CostReviewAllocation[]; after_allocations: CostReviewAllocation[];
};
export type CostReviewRun = {
  id: string; item_name: string; from_at: string; created_at: string;
  approved_at: string | null; applied_at: string | null; plan_version: number | null;
  status: "previewed" | "approved" | "applied" | "rejected";
  affected_outbound_count: number; cost_before: number | null; cost_after: number | null;
  inventory_quantity_before: number; inventory_quantity_after: number; note: string | null;
};
export type CostReviewDetail = CostReviewRun & {
  inventory_cost_reassignment_preview_lines: CostReviewLine[];
  source_layers: { id: string; event_at: string }[] | null;
};
const costReviewColumns = "id,item_name,from_at,created_at,approved_at,applied_at,plan_version,status,affected_outbound_count,cost_before,cost_after,inventory_quantity_before,inventory_quantity_after,note";

export const getInventoryCostReassignmentRun = async (runId: string): Promise<CostReviewDetail> => {
  const { data, error } = await supabase
    .from("inventory_cost_reassignment_runs")
    .select(`${costReviewColumns},inventory_cost_reassignment_preview_lines(*),source_layers:source_snapshot->layers`)
    .eq("id", runId)
    .single();
  if (error) throw error;
  return data as unknown as CostReviewDetail;
};

export const getInventoryCostReassignmentHistory = async (limit: number) => {
  const { data, error, count } = await supabase.from("inventory_cost_reassignment_runs")
    .select(costReviewColumns, { count: "exact" })
    .order("created_at", { ascending: false }).order("id", { ascending: false }).range(0, limit - 1);
  if (error) throw error;
  return { rows: data as unknown as CostReviewRun[], count: count ?? 0 };
};

export type InventoryCostIntegrityReport = {
  stockMismatchCount: number; layerMismatchCount: number; outboundMismatchCount: number;
  missingServiceCount: number;
  serviceReviewCount: number;
  missingServiceLines: { log_id: string; event_at: string; line_index: number; item_name: string; quantity: number; linked_quantity: number }[];
};
export const getInventoryCostIntegrityReport = async (limit: number): Promise<InventoryCostIntegrityReport> => {
  const { data, error } = await supabase.rpc("get_inventory_cost_integrity_report", { p_limit: limit });
  if (error) throw error;
  return data as InventoryCostIntegrityReport;
};

export type ServiceCostLink = { allocation_id: string; quantity: number };
export type ServiceCostEntry = {
  log_id: string; line_index: number; item_name: string; event_at: string; quantity: number;
  total_cost: number | null; allocated_cost: number | null; linked_cost: number | null;
  source: "manual" | "fifo" | "linked" | "missing" | "untracked"; snapshot: string;
  is_tracked: boolean;
  has_allocation: boolean;
  review?: { kind: "historical_manual" | "untracked_manual" | "offset_review" | "current_manual"; note: string } | null;
  manual: { unit_cost: number; note: string } | null;
  history: { id: string; created_at: string; note: string; before_cost: { total_cost: number | null }; after_cost: { total_cost: number | null } }[];
};
export const getServiceCostEntries = async (limit: number): Promise<{ count: number; rows: ServiceCostEntry[] }> => {
  const { data, error } = await supabase.rpc("get_service_cost_entries", { p_limit: limit });
  if (error) throw error;
  return data;
};
export const getServiceCostAttention = async (limit: number): Promise<{ count: number; rows: ServiceCostEntry[] }> => {
  const { data, error } = await supabase.rpc("get_service_cost_attention", { p_limit: limit });
  if (error) throw error;
  return data;
};
export const saveServiceManualCost = async (entry: ServiceCostEntry, unitCost: number | null, note: string) => {
  const { error } = await supabase.rpc("save_service_manual_cost", {
    p_log_id: entry.log_id, p_line_index: entry.line_index, p_snapshot: entry.snapshot,
    p_unit_cost: unitCost, p_note: note,
  });
  if (error) throw error;
};
export type ServiceCostContext = {
  log_id: string; line_index: number; item_name: string; event_at: string; quantity: number; snapshot: string;
  nearby: { id: string; position: "before" | "after"; event_at: string; event_type: string; quantity: number; total_cost: number | null; reference: string; restored: boolean;
    allocations: { quantity: number; unit_cost: number | null; received_at: string; source_layer_id: string }[] }[];
  candidates: { allocation_id: string; source_layer_id: string; unit_cost: number | null; consumed_quantity: number; available_quantity: number; linked_quantity: number;
    consumed_at: string; received_at: string; source_type: string; source_reference: string; note: string | null; eligible: boolean }[];
  history: { id: string; created_at: string; note: string; before_links: (ServiceCostLink & { unit_cost: number | null })[]; after_links: (ServiceCostLink & { unit_cost: number | null })[] }[];
};
export const getServiceCostLinkContext = async (logId: string, lineIndex: number): Promise<ServiceCostContext> => {
  const { data, error } = await supabase.rpc("get_service_cost_link_context", { p_log_id: logId, p_line_index: lineIndex });
  if (error) throw error;
  return data as ServiceCostContext;
};
export const saveServiceCostLinks = async (context: ServiceCostContext, links: ServiceCostLink[], note: string) => {
  const { error } = await supabase.rpc("save_service_cost_links", {
    p_log_id: context.log_id, p_line_index: context.line_index, p_snapshot: context.snapshot, p_links: links, p_note: note,
  });
  if (error) throw error;
};

export const saveInventoryTrackingSettings = async (
  settings: InventoryTrackingSettings,
) => {
  const { error } = await supabase.rpc("save_inventory_tracking_settings_v2", {
    p_untracked_categories: settings.untrackedCategories,
    p_item_modes: Object.entries(settings.itemModes).map(
      ([item_name, tracking_mode]) => ({ item_name, tracking_mode }),
    ),
  });
  if (error) throw error;
};

export type InventoryMovementQuery = {
  startDate?: string;
  endDate?: string;
  itemName?: string;
  referenceId?: string;
  movementGroup?: "out" | "in" | "correction";
  limit?: number;
  offset?: number;
  includeUnitPrices?: boolean;
  exactItemName?: string;
  exactItemNames?: string[];
};

export type InventoryMovementSummaryRow = {
  itemName: string;
  itemCode: string;
  direction: "in" | "out";
  totalQuantity: number;
  quantities: Record<string, number>;
};

export type InventoryMovementSummaryResult = {
  total: number;
  rows: InventoryMovementSummaryRow[];
};

export const getInventoryMovementSummary = async (options: {
  startDate: string;
  endDate: string;
  movementGroup?: "in" | "out";
  search?: string;
  sortKey: "code" | "name";
  sortDirection: "asc" | "desc";
  limit: number;
  offset: number;
}): Promise<InventoryMovementSummaryResult> => {
  const { data, error } = await supabase.rpc("get_inventory_movement_summary", {
    p_start_date: options.startDate,
    p_end_date: options.endDate,
    p_movement_group: options.movementGroup ?? null,
    p_search: options.search?.trim() || null,
    p_sort_key: options.sortKey,
    p_sort_direction: options.sortDirection,
    p_limit: options.limit,
    p_offset: options.offset,
  });
  if (error) throw error;
  const result = (data ?? {}) as { total?: unknown; rows?: unknown };
  return {
    total: typeof result.total === "number" ? result.total : 0,
    rows: Array.isArray(result.rows)
      ? result.rows.map((row) => {
          const value = row as Record<string, unknown>;
          return {
            itemName: String(value.itemName ?? ""),
            itemCode: String(value.itemCode ?? ""),
            direction: value.direction === "out" ? "out" : "in",
            totalQuantity: Number(value.totalQuantity ?? 0),
            quantities: Object.fromEntries(
              Object.entries((value.quantities ?? {}) as Record<string, unknown>)
                .map(([key, quantity]) => [key, Number(quantity)])
                .filter(([, quantity]) => Number.isFinite(quantity)),
            ),
          };
        })
      : [],
  };
};

export const getInventoryMovementCount = async (options: InventoryMovementQuery = {}) => {
  let query = supabase.from("inventory_movements").select("id", { count: "exact", head: true });
  // 과거 구글시트 이력이 한때 차감한 수량을 되돌린 시스템 보정값이다.
  // 현재 재고 정합성에는 남기되, 운영자가 보는 변동 이력·집계에서는 숨긴다.
  query = query.or("reference_type.neq.historical_sheet_import_repair,reference_type.is.null");
  if (options.startDate) query = query.gte("created_at", `${options.startDate}T00:00:00+09:00`);
  if (options.endDate) query = query.lte("created_at", `${options.endDate}T23:59:59.999+09:00`);
  if (options.itemName?.trim()) query = query.ilike("item_name", `%${options.itemName.trim()}%`);
  if (options.referenceId?.trim()) query = query.eq("reference_id", options.referenceId.trim());
  if (options.movementGroup === "out") query = query.lt("quantity_delta", 0);
  if (options.movementGroup === "in") query = query.gt("quantity_delta", 0);
  if (options.movementGroup === "correction") query = query.in("movement_type", ["outbound_edit", "outbound_cancel", "reversal"]);
  const { count, error } = await query;
  if (error) throw error;
  return count ?? 0;
};

export type ReturnHoldProcessingHistory = {
  id: string; action: string; itemName: string; quantity: number;
  returnedAt: string | null; returnCustomerName: string | null; returnCustomerPhone: string | null; returnNote: string | null;
  processedAt: string; serviceCustomerName: string | null; serviceCustomerPhone: string | null; processingNote: string | null;
};
export const getReturnHoldProcessingHistory = async (): Promise<ReturnHoldProcessingHistory[]> => {
  const { data, error } = await supabase.from("return_hold_processing_history_details").select("id,action,item_name,quantity,returned_at,return_customer_name,return_customer_phone,return_note,processed_at,service_customer_name,service_customer_phone,processing_note").order("processed_at", { ascending: false });
  if (error) throw error;
  return (data ?? []).map((row: Record<string, unknown>) => ({
    id: String(row.id), action: String(row.action), itemName: String(row.item_name ?? "품목 정보 없음"), quantity: Number(row.quantity ?? 0),
    returnedAt: row.returned_at == null ? null : String(row.returned_at), returnCustomerName: row.return_customer_name == null ? null : String(row.return_customer_name), returnCustomerPhone: row.return_customer_phone == null ? null : String(row.return_customer_phone), returnNote: row.return_note == null ? null : String(row.return_note),
    processedAt: String(row.processed_at), serviceCustomerName: row.service_customer_name == null ? null : String(row.service_customer_name), serviceCustomerPhone: row.service_customer_phone == null ? null : String(row.service_customer_phone), processingNote: row.processing_note == null ? null : String(row.processing_note),
  }));
};

export type InventoryMovementSummaryGroup = "all" | "out" | "in";

export const getInventoryMovementSummaryDefaultGroup = async (): Promise<InventoryMovementSummaryGroup> => {
  const { data, error } = await supabase
    .from("inventory_movement_summary_settings")
    .select("default_group")
    .eq("id", "default")
    .maybeSingle();
  if (error) throw error;
  return data?.default_group === "out" || data?.default_group === "in" ? data.default_group : "all";
};

export const saveInventoryMovementSummaryDefaultGroup = async (
  defaultGroup: InventoryMovementSummaryGroup,
) => {
  const { error } = await supabase.rpc("save_inventory_movement_summary_default_group", {
    p_default_group: defaultGroup,
  });
  if (error) throw error;
};

export const getInventoryMovements = async (
  options: InventoryMovementQuery = {},
): Promise<InventoryMovement[]> => {
  const pageSize = 1000;
  const movements: InventoryMovement[] = [];
  const requestedLimit = options.limit ?? Number.POSITIVE_INFINITY;
  const initialOffset = options.offset ?? 0;
  for (let from = initialOffset; movements.length < requestedLimit; from += pageSize) {
    let query = supabase
      .from("inventory_movements")
      .select(
        "id, item_name, movement_type, quantity_delta, quantity_after, reference_type, reference_id, reversed_movement_id, note, created_by, created_at, counterparty_name, counterparty_id, inventory_action, item_remark",
      )
      .or("reference_type.neq.historical_sheet_import_repair,reference_type.is.null")
      .order("created_at", { ascending: false })
      .order("id", { ascending: false });
    if (options.startDate) query = query.gte("created_at", `${options.startDate}T00:00:00+09:00`);
    if (options.endDate) query = query.lte("created_at", `${options.endDate}T23:59:59.999+09:00`);
    if (options.exactItemNames?.length) query = query.in("item_name", options.exactItemNames);
    else if (options.exactItemName) query = query.eq("item_name", options.exactItemName);
    else if (options.itemName?.trim()) query = query.ilike("item_name", `%${options.itemName.trim()}%`);
    if (options.referenceId?.trim()) query = query.eq("reference_id", options.referenceId.trim());
    if (options.movementGroup === "out") query = query.lt("quantity_delta", 0);
    if (options.movementGroup === "in") query = query.gt("quantity_delta", 0);
    if (options.movementGroup === "correction") query = query.in("movement_type", ["outbound_edit", "outbound_cancel", "reversal"]);
    const to = Math.min(from + pageSize - 1, from + requestedLimit - movements.length - 1);
    const { data, error } = await query.range(from, to);
    if (error) throw error;
    const page = (data ?? []).map((movement) => ({
      ...movement,
      unit_price: null,
    })) as unknown as InventoryMovement[];
    movements.push(...page);
    if (page.length < pageSize || movements.length >= requestedLimit) break;
  }
  if (options.includeUnitPrices && movements.length) {
    const { data, error } = await supabase.rpc(
      "get_inventory_movement_unit_prices",
      { p_movement_ids: movements.map((movement) => movement.id) },
    );
    // 단가 조회는 마스터 전용 보조 정보다. 이 조회가 실패해도 재고변동
    // 목록 자체가 비어 보이지 않도록 수량 이력은 계속 반환한다.
    if (error) return movements;
    const prices = (data ?? {}) as Record<string, number | null>;
    movements.forEach((movement) => {
      movement.unit_price = prices[movement.id] ?? null;
    });
  }
  const outboundLogIds = [
    ...new Set(
      movements
        .filter(
          (movement) =>
            movement.reference_type === "outbound_log" && movement.reference_id,
        )
        .map((movement) => movement.reference_id as string),
    ),
  ];
  const purchaseReceiptIds = [
    ...new Set(
      movements
        .filter(
          (movement) =>
            ["purchase_receipt", "purchase_receipt_reversal"].includes(
              movement.reference_type ?? "",
            ) && movement.reference_id,
        )
        .map((movement) => movement.reference_id as string),
    ),
  ];

  const [outboundResult, receiptResult] = await Promise.all([
    outboundLogIds.length
      ? supabase
          .from("logs")
          .select("id, customer_id, jsonb, customers(name, phone)")
          .in("id", outboundLogIds)
      : Promise.resolve({ data: [], error: null }),
    purchaseReceiptIds.length
      ? supabase
          .from("inventory_purchase_receipts")
          .select(
            "id, order_id, inventory_purchase_orders(inventory_suppliers(name))",
          )
          .in("id", purchaseReceiptIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  // 연결 정보가 없는 예전 이력도 계속 표시될 수 있도록 이름 조회 실패는
  // 전체 이력 조회 실패로 처리하지 않고 기존 메모를 대체 정보로 사용한다.
  const outboundNames = new Map<string, string>();
  const foundOutboundLogIds = new Set<string>();
  const outboundPhones = new Map<string, string>();
  const outboundCustomerIds = new Map<string, string>();
  const outboundItemDetails = new Map<
    string,
    { inventoryAction: InventoryMovement["inventory_action"]; remark: string }
  >();
  if (!outboundResult.error) {
    for (const row of outboundResult.data ?? []) {
      foundOutboundLogIds.add(String(row.id));
      const customers = Array.isArray(row.customers)
        ? row.customers[0]
        : row.customers;
      if (customers?.name) outboundNames.set(String(row.id), customers.name);
      if (customers?.phone) outboundPhones.set(String(row.id), customers.phone);
      if (row.customer_id) {
        outboundCustomerIds.set(String(row.id), String(row.customer_id));
      }
      const jsonb = row.jsonb as {
        items?: Array<{
          itemName?: unknown;
          inventoryAction?: unknown;
          remark?: unknown;
        }>;
      } | null;
      for (const item of Array.isArray(jsonb?.items) ? jsonb.items : []) {
        const itemName = normalizeInventoryItemName(
          String(item.itemName ?? ""),
        );
        if (!itemName) continue;
        const action = String(item.inventoryAction ?? "");
        const inventoryAction = [
          "out",
          "exchange_in",
          "exchange_out",
          "as_exchange_in",
          "as_exchange_out",
          "adjustment_in",
          "adjustment_out",
        ].includes(action)
          ? (action as InventoryMovement["inventory_action"])
          : null;
        const direction = ["exchange_in", "adjustment_in"].includes(action)
          ? "in"
          : "out";
        outboundItemDetails.set(
          `${row.id}\u0000${itemName}\u0000${direction}`,
          {
            inventoryAction,
            remark: String(item.remark ?? ""),
          },
        );
      }
    }
  }

  const supplierNames = new Map<string, string>();
  const receiptOrderIds = new Map<string, string>();
  if (!receiptResult.error) {
    for (const row of receiptResult.data ?? []) {
      const order = Array.isArray(row.inventory_purchase_orders)
        ? row.inventory_purchase_orders[0]
        : row.inventory_purchase_orders;
      const suppliers = Array.isArray(order?.inventory_suppliers)
        ? order.inventory_suppliers[0]
        : order?.inventory_suppliers;
      if (suppliers?.name) supplierNames.set(String(row.id), suppliers.name);
      if (row.order_id) {
        receiptOrderIds.set(String(row.id), String(row.order_id));
      }
    }
  }

  return movements.map((movement) => {
    const itemDetail = outboundItemDetails.get(
      `${movement.reference_id ?? ""}\u0000${normalizeInventoryItemName(movement.item_name)}\u0000${movement.quantity_delta > 0 ? "in" : "out"}`,
    );
    return {
      ...movement,
      counterparty_name:
        movement.reference_type === "outbound_log"
          ? (outboundNames.get(movement.reference_id ?? "") ??
            movement.counterparty_name ??
            null)
          : ["purchase_receipt", "purchase_receipt_reversal"].includes(
                movement.reference_type ?? "",
              )
            ? (supplierNames.get(movement.reference_id ?? "") ?? null)
            : null,
      counterparty_id:
        movement.reference_type === "outbound_log"
          ? (outboundCustomerIds.get(movement.reference_id ?? "") ??
            movement.counterparty_id ??
            null)
          : null,
      counterparty_phone: movement.reference_type === "outbound_log"
        ? outboundPhones.get(movement.reference_id ?? "") ?? null
        : null,
      outbound_log_status: movement.reference_type === "outbound_log"
        ? outboundResult.error ? "unknown" : foundOutboundLogIds.has(movement.reference_id ?? "") ? "available" : "missing"
        : undefined,
      purchase_order_id: [
        "purchase_receipt",
        "purchase_receipt_reversal",
      ].includes(movement.reference_type ?? "")
        ? (receiptOrderIds.get(movement.reference_id ?? "") ?? null)
        : null,
      inventory_action:
        itemDetail?.inventoryAction ?? movement.inventory_action ?? null,
      item_remark: itemDetail?.remark ?? movement.item_remark ?? null,
    };
  });
};

export const initializeInventory = async (entries: InventoryEntry[]) => {
  const { error } = await supabase.rpc("initialize_inventory", {
    p_items: entries.map((entry) => ({
      item_name: normalizeInventoryItemName(entry.item_name),
      quantity: entry.quantity,
    })),
  });
  if (error) throw error;
};

export const addInitialInventoryEntries = async (entries: InventoryEntry[]) => {
  const { error } = await supabase.rpc("add_initial_inventory_entries", {
    p_items: entries.map((entry) => ({
      item_name: normalizeInventoryItemName(entry.item_name),
      quantity: entry.quantity,
    })),
  });
  if (error) throw error;
};

export const resetInventoryForReinitialization = async () => {
  const { error } = await supabase.rpc("reset_inventory_for_reinitialization");
  if (error) throw error;
};

export const receiveInventory = async (
  entries: InventoryEntry[],
  note: string,
) => {
  const { error } = await supabase.rpc("receive_inventory", {
    p_items: entries.map((entry) => ({
      item_name: normalizeInventoryItemName(entry.item_name),
      quantity: entry.quantity,
      unit_price: entry.unit_price ?? null,
    })),
    p_note: note.trim() || null,
  });
  if (error) throw error;
};

export const reverseInventoryMovement = async (movementId: string) => {
  const { error } = await supabase.rpc("reverse_inventory_movement", {
    p_movement_id: movementId,
    p_note: "입고 취소",
  });
  if (error) throw error;
};

export const getInventorySuppliers = async (
  isAdmin = false,
): Promise<InventorySupplier[]> => {
  const { data, error } = await supabase
    .from("inventory_suppliers")
    .select(isAdmin ? "*" : "id, name, note, is_use")
    .order("name");
  if (error) throw error;
  return (data ?? []) as unknown as InventorySupplier[];
};
export const saveInventorySupplier = async (
  id: string | null,
  data: Omit<InventorySupplier, "id">,
) => {
  const { data: savedId, error } = await supabase.rpc(
    "save_inventory_supplier",
    {
      p_id: id,
      p_data: data,
    },
  );
  if (error) throw error;
  return savedId as string;
};
const attachPurchaseOrderUnitPrices = async (
  orders: PurchaseOrder[],
  isMaster: boolean,
): Promise<PurchaseOrder[]> => {
  if (!isMaster) return orders;
  const lineIds = orders.flatMap((order) =>
    order.inventory_purchase_order_lines.map((line) => line.id),
  );
  if (!lineIds.length) return orders;
  const { data, error } = await supabase.rpc(
    "get_inventory_purchase_order_unit_prices",
    { p_line_ids: lineIds },
  );
  // Unit prices are an optional master-only enhancement. Do not hide every
  // inbound order when that protected RPC is temporarily unavailable (for
  // example, while the API schema cache is catching up after a deployment).
  if (error) {
    console.error("입고 단가를 불러오지 못했습니다:", error);
    return orders;
  }
  const prices = (data ?? {}) as Record<string, number | null>;
  return orders.map((order) => ({
    ...order,
    inventory_purchase_order_lines: order.inventory_purchase_order_lines.map(
      (line) => ({ ...line, unit_price: prices[line.id] ?? null }),
    ),
  }));
};

// `sort_order` was added after purchase orders were already in use. A database
// that has not received that migration must still be able to show its inbound
// history, so preserve the returned line order as a temporary display order.
const addFallbackPurchaseLineSortOrder = <
  T extends { inventory_purchase_order_lines?: Record<string, unknown>[] },
>(orders: T[]) =>
  orders.map((order) => ({
    ...order,
    inventory_purchase_order_lines: (
      (order.inventory_purchase_order_lines ?? []) as Record<string, unknown>[]
    ).map((line, index) => ({ ...line, sort_order: index + 1 })),
  }));

const attachPurchaseOrderAdjustments = async <
  T extends { id: string; inventory_purchase_order_adjustments?: PurchaseOrderAdjustment[] },
>(orders: T[]): Promise<T[]> => {
  const orderIds = orders.map((order) => order.id);
  if (orderIds.length === 0) return orders;

  const { data, error } = await supabase
    .from("inventory_purchase_order_adjustments")
    .select("id, order_id, category_id, category_name, kind, amount, note")
    .in("order_id", orderIds);
  if (error) {
    return orders.map((order) => ({
      ...order,
      inventory_purchase_order_adjustments:
        order.inventory_purchase_order_adjustments ?? [],
    }));
  }

  const adjustmentsByOrderId = new Map<string, PurchaseOrderAdjustment[]>();
  for (const adjustment of data ?? []) {
    const { order_id, ...adjustmentRow } = adjustment;
    const rows = adjustmentsByOrderId.get(order_id) ?? [];
    rows.push(adjustmentRow as PurchaseOrderAdjustment);
    adjustmentsByOrderId.set(order_id, rows);
  }
  return orders.map((order) => ({
    ...order,
    inventory_purchase_order_adjustments:
      adjustmentsByOrderId.get(order.id) ?? [],
  }));
};

// Purchase-order screens use progressively smaller selects for databases that
// are in the middle of a schema rollout. Keep the newly added memo available
// even when one of those compatibility selects has to be used.
const attachPurchaseUnreceivedNotes = async <
  T extends { inventory_purchase_order_lines: { id: string }[] },
>(orders: T[]): Promise<T[]> => {
  const lineIds = orders.flatMap((order) =>
    order.inventory_purchase_order_lines.map((line) => line.id),
  );
  if (lineIds.length === 0) return orders;

  const { data, error } = await supabase.rpc("get_purchase_unreceived_notes", {
    p_line_ids: lineIds,
  });
  if (error) {
    console.error("미입고 메모를 불러오지 못했습니다:", error);
    return orders;
  }

  const notesByLineId = new Map(
    (data ?? []).map((line: { id: string; unreceived_note: string | null }) => [
      line.id,
      line.unreceived_note,
    ]),
  );
  return orders.map((order) => ({
    ...order,
    inventory_purchase_order_lines: order.inventory_purchase_order_lines.map(
      (line) => ({
        ...line,
        unreceived_note: notesByLineId.get(line.id) ?? null,
      }),
    ),
  }));
};

export const getPurchaseOrders = async (
  isMaster = false,
): Promise<PurchaseOrder[]> => {
  const lineColumns =
    "id, order_id, sort_order, item_name, ordered_quantity, received_quantity, pending_quantity, note, unreceived_note, quantity_checked_by, quantity_check_note, quantity_checked_at, handling_type, handling_note, customer_id, reservation_log_id, after_service_id, inbound_type";
  const { data, error } = await supabase
    .from("inventory_purchase_orders")
    .select(
      `*, inventory_suppliers(name), inventory_purchase_order_lines(${lineColumns}, customers(name, phone)), inventory_purchase_receipts(id, after_service_id, arrived_on, note, created_at, reversed_at, inventory_purchase_receipt_lines(id, order_line_id, item_name, quantity, note, quantity_check_note)), inventory_purchase_order_adjustments(id, category_id, category_name, kind, amount, note)`,
    )
    .order("created_at", { ascending: false });
  if (!error) {
    const ordersWithNotes = await attachPurchaseUnreceivedNotes(
      (data ?? []) as unknown as PurchaseOrder[],
    );
    return attachPurchaseOrderUnitPrices(ordersWithNotes, isMaster);
  }

  // Some environments can already have the handling columns while optional
  // adjustment / receipt-note migrations are still pending. Keep the saved
  // handling state instead of falling all the way back to `none`.
  const compatibleLineColumns =
    "id, order_id, item_name, ordered_quantity, received_quantity, pending_quantity, note, quantity_checked_at, handling_type, handling_note, customer_id, reservation_log_id, after_service_id, inbound_type";
  const { data: compatibleData, error: compatibleError } = await supabase
    .from("inventory_purchase_orders")
    .select(
      `*, inventory_suppliers(name), inventory_purchase_order_lines(${compatibleLineColumns}, customers(name, phone)), inventory_purchase_receipts(id, after_service_id, arrived_on, note, created_at, reversed_at, inventory_purchase_receipt_lines(id, order_line_id, item_name, quantity, note))`,
    )
    .order("created_at", { ascending: false });
  if (!compatibleError) {
    const compatibleOrders = await attachPurchaseOrderAdjustments(
      addFallbackPurchaseLineSortOrder(compatibleData ?? []).map((order) => ({
        ...order,
        inventory_purchase_receipts: order.inventory_purchase_receipts.map(
          (receipt: {
            inventory_purchase_receipt_lines: Record<string, unknown>[];
            [key: string]: unknown;
          }) => ({
            ...receipt,
            inventory_purchase_receipt_lines:
              receipt.inventory_purchase_receipt_lines.map(
                (line: Record<string, unknown>) => ({
                  ...line,
                  quantity_check_note: null,
                }),
              ),
          }),
        ),
      })) as unknown as PurchaseOrder[],
    );
    const ordersWithNotes = await attachPurchaseUnreceivedNotes(compatibleOrders);
    return attachPurchaseOrderUnitPrices(ordersWithNotes, isMaster);
  }

  // 신규 메모 열을 아직 적용하지 않은 DB에서도 입고 목록은 계속 표시한다.
  const legacyLineColumns =
    "id, order_id, item_name, ordered_quantity, received_quantity, pending_quantity, note, quantity_checked_at";
  const { data: legacyData, error: legacyError } = await supabase
    .from("inventory_purchase_orders")
    .select(
      `*, inventory_suppliers(name), inventory_purchase_order_lines(${legacyLineColumns}), inventory_purchase_receipts(id, after_service_id, arrived_on, note, created_at, reversed_at, inventory_purchase_receipt_lines(id, order_line_id, item_name, quantity))`,
    )
    .order("created_at", { ascending: false });
  if (legacyError) throw legacyError;
  const legacyOrders = await attachPurchaseOrderAdjustments(
    addFallbackPurchaseLineSortOrder(legacyData ?? []).map((order) => ({
      ...order,
      inventory_purchase_order_lines: order.inventory_purchase_order_lines.map(
        (line: Record<string, unknown>) => ({
          ...line,
          unreceived_note: null,
          quantity_check_note: null,
          handling_type: "none",
          handling_note: null,
          customer_id: null,
          reservation_log_id: null,
        }),
      ),
      inventory_purchase_receipts: order.inventory_purchase_receipts.map(
        (receipt: {
          inventory_purchase_receipt_lines: Record<string, unknown>[];
          [key: string]: unknown;
        }) => ({
          ...receipt,
          inventory_purchase_receipt_lines:
            receipt.inventory_purchase_receipt_lines.map(
              (line: Record<string, unknown>) => ({
                ...line,
                note: null,
                quantity_check_note: null,
              }),
            ),
        }),
      ),
    })) as unknown as PurchaseOrder[],
  );
  const ordersWithNotes = await attachPurchaseUnreceivedNotes(legacyOrders);
  return attachPurchaseOrderUnitPrices(ordersWithNotes, isMaster);
};

export const getPurchaseAdjustmentCategories = async (
  includeInactive = false,
): Promise<PurchaseAdjustmentCategory[]> => {
  let query = supabase
    .from("inventory_purchase_adjustment_categories")
    .select("id, name, kind, sort_order, is_active")
    .order("kind")
    .order("sort_order")
    .order("name");
  if (!includeInactive) query = query.eq("is_active", true);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as PurchaseAdjustmentCategory[];
};

export const savePurchaseAdjustmentCategory = async (values: {
  id?: string;
  name: string;
  kind: PurchaseAdjustmentCategory["kind"];
}): Promise<void> => {
  const { error } = await supabase.rpc(
    "save_inventory_purchase_adjustment_category",
    {
      p_id: values.id ?? null,
      p_name: values.name.trim(),
      p_kind: values.kind,
    },
  );
  if (error) throw error;
};

export const deactivatePurchaseAdjustmentCategory = async (
  id: string,
): Promise<void> => {
  const { error } = await supabase.rpc(
    "deactivate_inventory_purchase_adjustment_category",
    { p_id: id },
  );
  if (error) throw error;
};

export const savePurchaseOrderAdjustments = async (
  orderId: string,
  adjustments: Array<
    Pick<
      PurchaseOrderAdjustment,
      "category_id" | "category_name" | "kind" | "amount" | "note"
    >
  >,
): Promise<void> => {
  const { error } = await supabase.rpc(
    "save_inventory_purchase_order_adjustments",
    {
      p_order_id: orderId,
      p_adjustments: adjustments,
    },
  );
  if (error) throw error;
};

export const updatePurchaseOrderDetails = async (values: {
  orderId: string;
  supplierId: string;
  orderedOn: string;
  note: string;
  lines: Array<{
    id: string | null;
    item_name: string;
    ordered_quantity: number;
    unit_price: number | null;
    note: string;
    handling_type:
      | "none"
      | "demo"
      | "reservation"
      | "customer"
      | "memo"
      | "as_exchange_in";
    handling_note: string | null;
    customer_id: string | null;
    reservation_log_id: string | null;
  }>;
  receipts: Array<{
    id: string;
    arrived_on: string;
    note: string;
  }>;
  enteredTotalAmount?: number | null;
}): Promise<void> => {
  const { error } = await supabase.rpc(
    "update_inventory_purchase_order_details_with_final_amount",
    {
      p_order_id: values.orderId,
      p_supplier_id: values.supplierId,
      p_ordered_on: values.orderedOn,
      p_note: values.note || null,
      p_lines: values.lines,
      p_receipts: values.receipts,
      p_entered_total_amount: values.enteredTotalAmount ?? null,
    },
  );
  if (error) throw error;
};
export const createPurchaseOrder = async (
  supplierId: string,
  orderedOn: string,
  note: string,
  lines: Array<{
    item_name: string;
    quantity: number;
    unit_price: number | null;
    note: string;
    handling_type:
      | "none"
      | "demo"
      | "reservation"
      | "customer"
      | "memo"
      | "as_exchange_in";
    handling_note: string | null;
    customer_id: string | null;
    reservation_log_id: string | null;
  }>,
  adjustments: Array<{
    category_id: string | null;
    category_name: string;
    kind: PurchaseAdjustmentKind;
    amount: number;
    note: string | null;
  }> = [],
  enteredTotalAmount: number | null = null,
) => {
  const { data, error } = await supabase.rpc(
    "create_inventory_purchase_order_with_final_amount",
    {
      p_supplier_id: supplierId,
      p_ordered_on: orderedOn,
      p_note: note || null,
      p_lines: lines,
      p_adjustments: adjustments,
      p_entered_total_amount: enteredTotalAmount,
    },
  );
  if (error) throw error;
  return data as string;
};

export const getLatestPurchaseUnitPrice = async (itemName: string) => {
  const { data, error } = await supabase.rpc(
    "get_latest_inventory_purchase_unit_price",
    { p_item_name: itemName },
  );
  if (error) throw error;
  return data == null ? null : Number(data);
};

export type ReservationCustomer = {
  id: string;
  name: string;
  phone: string;
};

export type ReservationHistory = {
  id: string;
  customer_id: string;
  created_at: string;
  note: string;
  jsonb: Record<string, unknown>;
  customers?: { name: string; phone: string } | null;
};

export const getReservationHistories = async (): Promise<ReservationHistory[]> => {
  const { data, error } = await supabase
    .from("logs")
    .select("id, customer_id, created_at, note, jsonb, customers(name, phone)")
    .eq("category", "reservation")
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw error;
  return (data ?? []).map((history) => ({
    ...history,
    customers: Array.isArray(history.customers)
      ? history.customers[0] ?? null
      : history.customers ?? null,
  })) as unknown as ReservationHistory[];
};

export const searchReservationCustomers = async (
  keyword: string,
): Promise<ReservationCustomer[]> => {
  const normalized = keyword.trim();
  if (!normalized) return [];
  const safeKeyword = normalized.replace(/[,%()]/g, " ").trim();
  if (!safeKeyword) return [];
  const { data, error } = await supabase
    .from("customers")
    .select("id, name, phone")
    .or(`name.ilike.%${safeKeyword}%,phone.ilike.%${safeKeyword}%`)
    .limit(20);
  if (error) throw error;
  return (data ?? []) as ReservationCustomer[];
};

export const getCustomerReservationHistories = async (
  customerId: string,
): Promise<ReservationHistory[]> => {
  if (!customerId) return [];
  const { data, error } = await supabase
    .from("logs")
    .select("id, customer_id, created_at, note, jsonb")
    .eq("customer_id", customerId)
    .eq("category", "reservation")
    .order("created_at", { ascending: false })
    .limit(30);
  if (error) throw error;
  return (data ?? []) as ReservationHistory[];
};
export const setPurchaseArrivalQuantity = async (
  lineId: string,
  quantity: number,
) => {
  const { error } = await supabase.rpc("set_purchase_arrival_quantity", {
    p_line_id: lineId,
    p_quantity: quantity,
  });
  if (error) throw error;
};

export const savePurchaseUnreceivedNote = async (
  lineId: string,
  note: string,
) => {
  const { error } = await supabase.rpc("save_purchase_unreceived_note", {
    p_line_id: lineId,
    p_note: note,
  });
  if (error) throw error;
};

export const updatePurchaseOrderQuantity = async (
  lineId: string,
  quantity: number,
) => {
  const { error } = await supabase.rpc("update_purchase_order_quantity", {
    p_line_id: lineId,
    p_quantity: quantity,
  });
  if (error) throw error;
};
export const checkPurchaseArrivalQuantity = async (lineId: string) => {
  const { error } = await supabase.rpc("check_purchase_arrival_quantity", {
    p_line_id: lineId,
  });
  if (error) throw error;
};
export const processPurchaseArrival = async (
  orderId: string,
  arrivedOn: string,
  note: string,
) => {
  const { error } = await supabase.rpc("process_purchase_arrival", {
    p_order_id: orderId,
    p_arrived_on: arrivedOn,
    p_note: note || null,
  });
  if (error) throw error;
};
export const closePurchaseOrderRemainder = async (
  orderId: string,
  reason: string,
) => {
  const { error } = await supabase.rpc("close_purchase_order_remainder", {
    p_order_id: orderId,
    p_reason: reason,
  });
  if (error) throw error;
};
export const reversePurchaseReceipt = async (
  receiptId: string,
  reason: string,
) => {
  const { error } = await supabase.rpc("reverse_purchase_receipt", {
    p_receipt_id: receiptId,
    p_reason: reason,
  });
  if (error) throw error;
};
export const deletePurchaseOrderHistory = async (orderId: string) => {
  const { error } = await supabase.rpc("delete_purchase_order_history", {
    p_order_id: orderId,
  });
  if (error) throw error;
};
