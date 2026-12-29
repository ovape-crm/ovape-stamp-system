import {
  LogCategoryEnum,
  LogCategoryEnumType,
  PaymentTypeEnumType,
  StoreTypeEnumType,
} from "@/app/_enums/enums";
import type { StampLogMeta } from "@/app/_domains/_stamp/_services/stampService";
import { confirmOutboundInventory } from "@/app/_domains/_inventory/_services/outboundInventoryService";
import {
  AfterServiceLogsResType,
  CustomersLogsResType,
  LogsResType,
} from "@/app/_domains/_log/_types/log.types";
import supabase from "@/libs/supabaseClient";
import { resolveCurrentWorkerName as resolveActiveWorkerName } from "@/app/_domains/_workJournal/_utils/currentWorker";
import { hasAdminAccess, type OssRole } from "@/app/_domains/_user/_utils/userRole";
import { formatOutboundMemoRemark, syncOutboundMemoRemark } from "@/app/_domains/_customer/_services/outboundMemoRemarkService";

export type HistoryTransferCustomer = {
  id: string;
  name: string;
  phone: string;
};

export const searchHistoryTransferCustomers = async (keyword: string) => {
  const normalized = keyword.trim();
  if (!normalized) return [] as HistoryTransferCustomer[];
  const phoneKeyword = normalized.replace(/\D/g, "");

  let query = supabase
    .from("customers")
    .select("id, name, phone")
    .order("name")
    .limit(10);
  query = phoneKeyword
    ? query.or(`name.ilike.%${normalized}%,phone.ilike.%${phoneKeyword}%`)
    : query.ilike("name", `%${normalized}%`);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []).map((customer) => ({
    id: String(customer.id),
    name: customer.name,
    phone: customer.phone,
  }));
};

export const updateHistoryMasterMetadata = async (values: {
  logId: string;
  customerId: string;
  createdAt: string;
  workerName: string;
}) => {
  const { data, error } = await supabase.rpc("master_update_log_metadata", {
    p_log_id: values.logId,
    p_customer_id: values.customerId,
    p_created_at: values.createdAt,
    p_worker_name: values.workerName,
  });
  if (error) throw error;
  const updated = data?.[0];
  if (!updated) throw new Error("HISTORY_METADATA_UPDATE_NOT_RETURNED");
  return updated as {
    id: string;
    customer_id: string;
    created_at: string;
    updated_at: string;
    jsonb: Record<string, unknown>;
  };
};

const resolveCurrentWorkerName = async () => {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (session) {
    const { data: currentUser } = await supabase
      .from("users")
      .select("oss_role")
      .eq("id", session.user.id)
      .maybeSingle();
    if (hasAdminAccess(currentUser?.oss_role as OssRole | undefined)) return currentUser?.oss_role === "master" ? "마스터" : "관리자";
  }

  return resolveActiveWorkerName();
};

export const withCreatedWorker = async (
  jsonb: Record<string, unknown> | null,
) => {
  const workerName = await resolveCurrentWorkerName();
  return {
    ...(jsonb ?? {}),
    ...(workerName ? { createdWorkerName: workerName } : {}),
  };
};

const withModifiedWorker = async (jsonb: Record<string, unknown>) => {
  const workerName = await resolveCurrentWorkerName();
  const modifiedAt = new Date().toISOString();
  const storedHistory = Array.isArray(jsonb.modificationHistory)
    ? jsonb.modificationHistory.filter(
        (
          item,
        ): item is {
          workerName: string;
          modifiedAt: string;
        } =>
          typeof item === "object" &&
          item !== null &&
          typeof (item as Record<string, unknown>).workerName === "string" &&
          typeof (item as Record<string, unknown>).modifiedAt === "string",
      )
    : [];
  const legacyHistory =
    storedHistory.length === 0 &&
    typeof jsonb.modifiedWorkerName === "string" &&
    typeof jsonb.modifiedAt === "string"
      ? [
          {
            workerName: jsonb.modifiedWorkerName,
            modifiedAt: jsonb.modifiedAt,
          },
        ]
      : [];
  const nextWorkerName = workerName || "알 수 없음";

  return {
    ...jsonb,
    modifiedWorkerName: nextWorkerName,
    modifiedAt,
    modificationHistory: [
      ...storedHistory,
      ...legacyHistory,
      { workerName: nextWorkerName, modifiedAt },
    ],
  };
};

/**
 * 로그 추가
 */
export const createLog = async (
  category: LogCategoryEnumType["value"],
  customerId: string,
  action: string,
  note: string = "",
  jsonb: Record<string, unknown> | null = null,
) => {
  // 현재 세션에서 user id 가져오기
  const {
    data: { session },
    error: sessionError,
  } = await supabase.auth.getSession();

  if (sessionError || !session) {
    throw new Error("세션을 찾을 수 없습니다");
  }

  const adminId = session.user.id;

  const { data, error } = await supabase
    .from("logs")
    .insert({
      admin_id: adminId,
      customer_id: customerId,
      action,
      note,
      jsonb: await withCreatedWorker(jsonb),
      category,
    })
    .select()
    .single();

  if (error) throw error;

  return data;
};

/**
 * 특정 고객의 로그 조회 (최신순)
 */
export const getLogsByCustomer = async (
  category: LogCategoryEnumType["value"] = "stamp",
  customerId: string,
  limit = 10,
  offset = 0,
): Promise<CustomersLogsResType> => {
  const from = offset;
  const to = offset + limit - 1;
  const { data, error } = await supabase
    .from("logs")
    .select(
      `
      *,
      users!admin_id(name, email, oss_role)
    `,
    )
    .eq("customer_id", customerId)
    .eq("category", category)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(from, to);

  if (error) throw error;

  return data;
};

export const getCustomerLogById = async (customerId: string, logId: string): Promise<CustomersLogsResType[number] | null> => {
  const { data, error } = await supabase.from("logs")
    .select("*, users!admin_id(name, email, oss_role)")
    .eq("customer_id", customerId)
    .eq("category", LogCategoryEnum.STAMP.value)
    .eq("id", logId)
    .maybeSingle();
  if (error) throw error;
  return data;
};

export const getAfterServiceStampLog = async (
  afterServiceId: number,
  operation: "cost" | "exchange",
) => {
  const { data, error } = await supabase
    .from("logs")
    .select("*")
    .eq("category", LogCategoryEnum.STAMP.value)
    .eq("after_service_id", afterServiceId)
    .contains("jsonb", { afterServiceOperation: operation })
    .maybeSingle();
  if (error) throw error;
  return data;
};

/** A/S 교환 수정용: 재고 이동을 다시 실행하지 않고 출고 이력 내용만 변경한다. */
export const updateStampLogHistoryOnly = async (
  logId: string,
  note: string,
  paymentType: PaymentTypeEnumType["value"],
  logMeta: StampLogMeta,
) => {
  const { data: existing, error: fetchError } = await supabase
    .from("logs")
    .select("jsonb")
    .eq("id", logId)
    .single();
  if (fetchError) throw fetchError;

  const currentJsonb =
    (existing?.jsonb as Record<string, unknown> | null) ?? {};
  const nextJsonb = {
    ...currentJsonb,
    ...logMeta,
    paymentType,
  };
  const { error } = await supabase
    .from("logs")
    .update({
      note,
      jsonb: nextJsonb,
      after_service_id: logMeta.afterServiceId ?? null,
    })
    .eq("id", logId);
  if (error) throw error;
};

export const createAfterServiceLog = async (
  customerId: string | null,
  afterServiceId: number,
  action: string,
  note: string = "",
  jsonb: Record<string, unknown> | null = null,
) => {
  // 현재 세션에서 user id 가져오기
  const {
    data: { session },
    error: sessionError,
  } = await supabase.auth.getSession();

  if (sessionError || !session) {
    throw new Error("세션을 찾을 수 없습니다");
  }

  const adminId = session.user.id;

  const { data, error } = await supabase
    .from("logs")
    .insert({
      admin_id: adminId,
      customer_id: customerId ? String(customerId) : null,
      action,
      note,
      jsonb,
      category: LogCategoryEnum.AFTER_SERVICE.value,
      after_service_id: afterServiceId,
    })
    .select()
    .single();

  if (error) throw error;

  return data;
};

/**
 * AS 로그 조회
 */
export const getLogsByAfterServiceId = async (
  afterServiceId: number,
  limit = 10,
  offset = 0,
): Promise<AfterServiceLogsResType> => {
  const from = offset;
  const to = offset + limit - 1;
  const { data, error } = await supabase
    .from("logs")
    .select(
      `*,
      users!admin_id(name, email, oss_role)`,
    )
    .eq("after_service_id", afterServiceId)
    .eq("category", "after_service")
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(from, to);

  if (error) throw error;

  return data;
};
/**
 * 전체 로그 조회 (페이지네이션)
 */
export const getLogs = async (
  limit = 10,
  offset = 0,
  category: LogCategoryEnumType["value"] = "stamp",
  dateRange?: { start: string; end: string },
  paymentMethod?: string,
  searchKeyword?: string,
): Promise<LogsResType[]> => {
  const from = offset;
  const to = offset + limit - 1;
  let query = supabase
    .from("logs")
    .select(
      `
      *,
      users!admin_id(name, email, oss_role),
      customers(name, phone, address, note, gender, is_stamp_eligible)
    `,
    )
    .eq("category", category);

  if (dateRange) {
    query = query
      .gte("created_at", dateRange.start)
      .lte("created_at", `${dateRange.end}T23:59:59.999Z`);
  }

  if (paymentMethod) {
    const splitPaymentFilter = JSON.stringify([{ paymentType: paymentMethod }]);
    query = query.or(
      `jsonb->>paymentType.eq.${paymentMethod},jsonb->payments.cs.${splitPaymentFilter}`,
    );
  }

  if (searchKeyword) {
    const { data: matchedLogs, error: searchError } = await supabase.rpc(
      "search_history_log_ids",
      {
        p_category: category,
        p_keyword: searchKeyword,
        p_start_at: dateRange?.start ?? null,
        p_end_at: dateRange ? `${dateRange.end}T23:59:59.999Z` : null,
        p_payment_method: paymentMethod ?? null,
      },
    );
    if (searchError) throw searchError;

    const matchedIds = (matchedLogs ?? []).map(
      (log: { id: number | string }) => String(log.id),
    );
    if (matchedIds.length === 0) return [];
    query = query.in("id", matchedIds);
  }

  const { data, error } = await query
    .order("created_at", { ascending: !!dateRange })
    .order("id", { ascending: !!dateRange })
    .range(from, to);

  if (error) throw error;
  return data;
};

export const getInventoryAdjustmentLogsForHistory = async (
  dateRange?: { start: string; end: string } | null,
): Promise<LogsResType[]> => {
  const { data, error } = await supabase.rpc(
    "get_inventory_adjustment_logs_for_history",
    {
      p_start_at: dateRange?.start
        ? `${dateRange.start}T00:00:00+09:00`
        : null,
      p_end_at: dateRange?.end
        ? `${dateRange.end}T23:59:59.999+09:00`
        : null,
      p_limit: 100,
    },
  );
  if (error) throw error;
  return (data ?? []).map(
    ({ log_data }: { log_data: LogsResType }) => log_data,
  );
};

/**
 * 로그 삭제
 */
export const deleteLog = async (logId: string) => {
  const { data, error } = await supabase.rpc(
    "cancel_or_delete_log_operation_with_stamp_count",
    {
    p_log_id: String(logId),
    },
  );
  if (error) throw error;
  if (Array.isArray(data)) {
    return { deletedLogIds: data.map(String), stampCount: undefined };
  }
  const result = data as { deletedLogIds?: unknown; stampCount?: unknown } | null;
  return {
    deletedLogIds: Array.isArray(result?.deletedLogIds)
      ? result.deletedLogIds.map(String)
      : [String(logId)],
    stampCount:
      typeof result?.stampCount === "number" ? result.stampCount : undefined,
  };
};

/**
 * 출고 메모에서 파생된 고객 특이사항을 수정한다.
 * 원출고의 extraNote를 원본으로 유지하고, 이력에 보이는 특이사항은 그 원본을 다시 동기화한다.
 */
export const updateOutboundMemoRemark = async ({
  customerId,
  sourceLogId,
  content,
}: {
  customerId: string;
  sourceLogId: string;
  content: string;
}) => {
  const { data: sourceLog, error: sourceError } = await supabase
    .from("logs")
    .select("id, jsonb, created_at")
    .eq("id", sourceLogId)
    .eq("customer_id", customerId)
    .single();
  if (sourceError) throw sourceError;

  const sourceJsonb =
    (sourceLog.jsonb as Record<string, unknown> | null) ?? {};
  const nextJsonb = await withModifiedWorker({
    ...sourceJsonb,
    extraNote: content.trim(),
    outboundMemoRemark: true,
  });
  const trimmedContent = content.trim();
  const sourceLogIdText = String(sourceLog.id);
  const { error } = await supabase.rpc("update_outbound_memo_remark", {
    p_customer_id: Number(customerId),
    p_source_log_id: sourceLogIdText,
    p_source_jsonb: nextJsonb,
    p_remark_note: trimmedContent
      ? formatOutboundMemoRemark({
          content: trimmedContent,
          createdAt: sourceLog.created_at,
          workerName:
            typeof sourceJsonb.createdWorkerName === "string"
              ? sourceJsonb.createdWorkerName
              : "직원",
        })
      : null,
    p_remark_jsonb: await withCreatedWorker({
      paymentType: "remark",
      outboundMemoSourceLogId: sourceLogIdText,
    }),
  });
  if (error) throw error;
};

/**
 * 로그 노트 업데이트
 */
type UpdatedLogNoteResult = {
  action: string;
  note: string;
  jsonb: StampLogMeta;
  updated_at: string;
  stampCount?: number;
};

export const updateLogNote = async (
  logId: string,
  note: string,
  paymentType?: PaymentTypeEnumType["value"],
  storeName?: StoreTypeEnumType["value"],
  logMeta?: StampLogMeta,
  action?: string,
): Promise<UpdatedLogNoteResult> => {
  const { data: existing, error: fetchError } = await supabase
    .from("logs")
    .select("jsonb, category, customer_id, created_at")
    .eq("id", logId)
    .single();

  if (fetchError) throw fetchError;

  if (
    logMeta?.items &&
    existing?.category === LogCategoryEnum.STAMP.value &&
    !(await confirmOutboundInventory(logMeta.items, logId))
  ) {
    throw new Error("사용자가 출고 수정을 취소했습니다.");
  }

  const currentJsonb =
    (existing?.jsonb as Record<string, unknown> | null) ?? {};
  const nextJsonb: Record<string, unknown> = { ...currentJsonb };
  if (paymentType !== undefined) nextJsonb.paymentType = paymentType;
  if (storeName !== undefined) nextJsonb.storeName = storeName;
  if (logMeta !== undefined) {
    nextJsonb.totalAmount = logMeta.totalAmount;
    nextJsonb.items = logMeta.items;
    nextJsonb.outboundMemoRemark = Boolean(logMeta.outboundMemoRemark);
    if (logMeta.liquidSale) {
      nextJsonb.liquidSale = logMeta.liquidSale;
    } else {
      delete nextJsonb.liquidSale;
    }
    if (logMeta.stampAccrual) {
      nextJsonb.stampAccrual = logMeta.stampAccrual;
    } else {
      delete nextJsonb.stampAccrual;
    }
    if (logMeta.couponUse) {
      nextJsonb.couponUse = logMeta.couponUse;
    } else {
      delete nextJsonb.couponUse;
    }
    if (logMeta.discount) {
      nextJsonb.discount = logMeta.discount;
    } else {
      delete nextJsonb.discount;
    }
    if (logMeta.extraNote) {
      nextJsonb.extraNote = logMeta.extraNote;
    } else {
      delete nextJsonb.extraNote;
    }
    if (logMeta.xCustomerName !== undefined) {
      nextJsonb.xCustomerName = logMeta.xCustomerName;
    } else {
      delete nextJsonb.xCustomerName;
    }
    if (logMeta.xPhoneLastDigits !== undefined) {
      nextJsonb.xPhoneLastDigits = logMeta.xPhoneLastDigits;
    } else {
      delete nextJsonb.xPhoneLastDigits;
    }
    if (logMeta.transferPayerName !== undefined) {
      nextJsonb.transferPayerName = logMeta.transferPayerName;
    } else {
      delete nextJsonb.transferPayerName;
    }
    nextJsonb.deliveryMethod = logMeta.deliveryMethod ?? "store_visit";
    if (logMeta.deliveryType) {
      nextJsonb.deliveryType = logMeta.deliveryType;
    } else {
      delete nextJsonb.deliveryType;
    }
    if (logMeta.parcelCarrier) {
      nextJsonb.parcelCarrier = logMeta.parcelCarrier;
    } else {
      delete nextJsonb.parcelCarrier;
    }
    if (logMeta.deliveryAddressSource) {
      nextJsonb.deliveryAddressSource = logMeta.deliveryAddressSource;
    } else {
      delete nextJsonb.deliveryAddressSource;
    }
    if (logMeta.deliveryAddress) {
      nextJsonb.deliveryAddress = logMeta.deliveryAddress;
    } else {
      delete nextJsonb.deliveryAddress;
    }
    if (logMeta.deliveryFee !== undefined) {
      nextJsonb.deliveryFee = logMeta.deliveryFee;
    } else {
      delete nextJsonb.deliveryFee;
    }
    if (logMeta.deliveryBaseFee !== undefined) {
      nextJsonb.deliveryBaseFee = logMeta.deliveryBaseFee;
    } else {
      delete nextJsonb.deliveryBaseFee;
    }
    if (logMeta.payments?.length) {
      nextJsonb.payments = logMeta.payments;
    } else {
      delete nextJsonb.payments;
    }
  }

  const nextJsonbWithWorker = await withModifiedWorker(nextJsonb);
  // 출고 이력은 품목·적립·쿠폰 변경을 하나의 DB 트랜잭션에서 처리해야 한다.
  // 이전에는 쿠폰이 바뀔 때만 RPC를 사용해 일반 직원 수정 시 로그만 먼저
  // 저장되고, 뒤이은 스탬프 변경 권한 오류로 수량이 어긋날 수 있었다.
  const requiresOutboundReconciliation =
    existing?.category === LogCategoryEnum.STAMP.value &&
    action !== undefined &&
    logMeta !== undefined;
  let updatedLog: Omit<UpdatedLogNoteResult, "stampCount">;
  let updatedStampCount: number | undefined;

  if (requiresOutboundReconciliation) {
    const { data: reconciliationResult, error: reconciliationError } =
      await supabase.rpc("update_outbound_log_with_coupon_reconciliation", {
        p_log_id: String(logId),
        p_note: note,
        p_jsonb: nextJsonbWithWorker,
        p_action: action,
      });
    if (reconciliationError) throw reconciliationError;

    const result = reconciliationResult as {
      log?: Record<string, unknown>;
      stampCount?: unknown;
    } | null;
    if (!result?.log) {
      throw new Error("COUPON_RECONCILIATION_RESULT_NOT_RETURNED");
    }
    updatedLog = result.log as Omit<UpdatedLogNoteResult, "stampCount">;
    if (typeof result.stampCount === "number") {
      updatedStampCount = result.stampCount;
    }
  } else {
    const { data, error } = await supabase
      .from("logs")
      .update({ note, jsonb: nextJsonbWithWorker })
      .eq("id", logId)
      .select()
      .single();
    if (error) throw error;
    updatedLog = data as Omit<UpdatedLogNoteResult, "stampCount">;

    if (action !== undefined) {
    const { data: actionResult, error: actionError } = await supabase.rpc(
      "update_stamp_log_action",
      { p_log_id: String(logId), p_action: action },
    );
    if (actionError) throw actionError;
    updatedLog = {
      ...data,
      action:
        typeof (actionResult as { action?: unknown } | null)?.action === "string"
          ? (actionResult as { action: string }).action
          : action,
    };
    if (typeof (actionResult as { stampCount?: unknown } | null)?.stampCount === "number") {
      updatedStampCount = (actionResult as { stampCount: number }).stampCount;
    }
    }
  }
  if (logMeta?.outboundMemoRemark && existing?.customer_id && existing.created_at) {
    await syncOutboundMemoRemark({
      customerId: String(existing.customer_id),
      sourceLogId: String(logId),
      content: logMeta.extraNote ?? "",
      createdAt: existing.created_at,
      workerName:
        typeof nextJsonb.createdWorkerName === "string"
          ? nextJsonb.createdWorkerName
          : "직원",
    });
  }
  return { ...updatedLog, stampCount: updatedStampCount };
};

/**
 * A/S 진행 이력의 메모만 변경한다. 재고·원가와 연결된 출고 로그는 jsonb를
 * 건드리면 보호 트리거가 동작하므로, 메모 수정에는 이 경로를 사용해야 한다.
 */
export const updateAfterServiceLogNoteOnly = async (
  logId: string,
  note: string,
) => {
  const { error } = await supabase.rpc("update_after_service_log_note", {
    p_log_id: Number(logId),
    p_note: note,
  });

  if (error) throw error;
};

export const updateExchangeHistoryNoteOnly = async (
  logId: string,
  note: string,
) => {
  const { error } = await supabase.rpc("update_exchange_history_note", {
    p_log_id: Number(logId),
    p_note: note,
  });
  if (error) throw error;
};
