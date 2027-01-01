import supabase from "@/libs/supabaseClient";
import { getInventoryQuantitiesByItemId } from "@/app/_domains/_inventory/_services/inventoryItemQuantityService";

export type ProductSearchItem = {
  id: string;
  category_id: string | null;
  item_code: string;
  item_name: string;
  selling_price: number | null;
  liquid_type: string | null;
  liquid_flavor: string | null;
  note: string | null;
  is_use: boolean;
  current_quantity: number | null;
  item_categories: { name: string } | null;
  locations: string[];
};

export const getProductSearchItems = async (): Promise<ProductSearchItem[]> => {
  const getAllItems = async () => {
    const items: ProductSearchItem[] = [];
    const pageSize = 1000;
    for (let from = 0; ; from += pageSize) {
      const { data, error } = await supabase
      .from("items")
      .select(
        "id, category_id, item_code, item_name, selling_price, liquid_type, liquid_flavor, note, is_use, item_categories(name)",
      )
      .order("item_name")
      .order("id")
      .range(from, from + pageSize - 1);
      if (error) throw error;
      items.push(...(data as unknown as ProductSearchItem[] ?? []));
      if ((data ?? []).length < pageSize) break;
    }
    return items;
  };
  const [items, locationsResult] = await Promise.all([
    getAllItems(),
    supabase
      .from("liqud_stand_cells")
      .select(
        "item_name, secondary_item_name, column_index, liqud_stand_sections(name)",
      ),
  ]);
  const locationsByItemName = new Map<string, string[]>();
  const quantityByItemId = await getInventoryQuantitiesByItemId(
    items.map((item) => ({
      id: item.id,
      item_name: item.item_name,
    })),
  );
  for (const cell of locationsResult.error
    ? []
    : (locationsResult.data ?? [])) {
    const section = Array.isArray(cell.liqud_stand_sections)
      ? cell.liqud_stand_sections[0]
      : cell.liqud_stand_sections;
    const location = `${section?.name ?? "시연대"} 1-${cell.column_index + 1}`;
    for (const itemName of [cell.item_name, cell.secondary_item_name]) {
      if (!itemName) continue;
      locationsByItemName.set(itemName, [
        ...(locationsByItemName.get(itemName) ?? []),
        location,
      ]);
    }
  }

  return items.map((item) => ({
    ...item,
    item_categories: Array.isArray(item.item_categories)
      ? (item.item_categories[0] ?? null)
      : item.item_categories,
    locations: locationsByItemName.get(item.item_name) ?? [],
    current_quantity: quantityByItemId.get(String(item.id)) ?? null,
  })) as ProductSearchItem[];
};
