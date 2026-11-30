import supabase from "@/libs/supabaseClient";

export type InventoryStockFilterSettings = {
  stockView: "overview" | "return-hold";
  status: "all" | "normal" | "out" | "negative";
  usage: "all" | "active" | "inactive";
  dateMode: "today" | "custom";
};

export const inventoryStockFilterSettingKey = ["inventory", "stock-filter-settings"] as const;

export const getInventoryStockFilterSettings = async (): Promise<InventoryStockFilterSettings> => {
  const { data, error } = await supabase.from("inventory_stock_filter_settings").select("stock_view,status,usage,date_mode").eq("id", 1).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("재고 필터 기본값이 없습니다.");
  return { stockView: data.stock_view as InventoryStockFilterSettings["stockView"], status: data.status as InventoryStockFilterSettings["status"], usage: data.usage as InventoryStockFilterSettings["usage"], dateMode: data.date_mode as InventoryStockFilterSettings["dateMode"] };
};

export const saveInventoryStockFilterSettings = async (settings: Partial<InventoryStockFilterSettings>) => {
  const { error } = await supabase.from("inventory_stock_filter_settings").update({
    ...(settings.stockView !== undefined ? { stock_view: settings.stockView } : {}),
    ...(settings.status !== undefined ? { status: settings.status } : {}),
    ...(settings.usage !== undefined ? { usage: settings.usage } : {}),
    ...(settings.dateMode !== undefined ? { date_mode: settings.dateMode } : {}),
    updated_at: new Date().toISOString(),
  }).eq("id", 1).select("id").single();
  if (error) throw error;
};
