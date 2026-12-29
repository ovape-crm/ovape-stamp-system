"use client";

import Button from "@/app/_components/Button";
import {
  BreathTypeEnum,
  BreathTypeEnumType,
  PaymentTypeEnum,
  PaymentTypeEnumType,
  StoreTypeEnum,
  StoreTypeEnumType,
} from "@/app/_enums/enums";
import { useQuery } from "@tanstack/react-query";
import { itemKeys } from "@/app/_domains/_item/_queryKeys/itemKeys";
import { searchOutboundItems } from "@/app/_domains/_item/_services/itemService";
import { getLiquidSaleExtraBottlePrices, getLiquidSalePriceRules, liquidSaleExtraBottlePriceKey, liquidSalePriceRuleKey } from "@/app/_domains/_item/_services/liquidSalePriceRuleService";
import { calculateLiquidSale, getLiquidCouponValidationError, type LiquidKind } from "@/app/_domains/_item/_utils/liquidSaleCalculation";
import { useOutboundMemoRules } from "@/app/_domains/_item/_hooks/useOutboundMemoRules";
import type { ItemType } from "@/app/_domains/_item/_types/item.types";
import type {
  OutboundMemoRule,
  OutboundMemoRuleOutboundType,
} from "@/app/_domains/_item/_types/outboundMemoRule.types";
import toast from "react-hot-toast";
import type {
  StampLogItem,
  StampLogMeta,
} from "@/app/_domains/_stamp/_services/stampService";
import {
  getAdjustmentInCostOptions,
  getCustomerExchangeSaleOptions,
  getCouponUsageNote,
} from "@/app/_domains/_stamp/_services/stampService";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CustomerMode } from "@/app/_domains/_customer/_utils/specialCustomer";
import { formatPhoneNumber } from "@/app/_utils/utils";

const ovapePaymentTypes = [
  PaymentTypeEnum.CARD,
  PaymentTypeEnum.TRANSFER,
  PaymentTypeEnum.CASH,
  PaymentTypeEnum.KAKAOTALK,
  PaymentTypeEnum.CASH_RECEIPT,
  PaymentTypeEnum.TRANSFER_CASH_RECEIPT,
];

const eguVapePaymentTypes = [
  PaymentTypeEnum.EGU_CARD,
  PaymentTypeEnum.EGU_TRANSFER,
  PaymentTypeEnum.EGU_CASH,
  PaymentTypeEnum.EGU_CASH_RECEIPT,
  PaymentTypeEnum.EGU_TRANSFER_CASH_RECEIPT,
];

const paymentTypesByStore = {
  [StoreTypeEnum.OVAPE.value]: ovapePaymentTypes,
  [StoreTypeEnum.EGU_VAPE.value]: eguVapePaymentTypes,
};

const remarkOptions = [
  { value: "", name: "미입력" },
  { value: "service", name: "서비스" },
  { value: "exchange_in", name: "교환입고" },
  { value: "exchange_out", name: "교환출고" },
  { value: "custom", name: "메모입력" },
  { value: "price_adjust", name: "가격조정" },
] as const;

type RemarkOptionValue =
  | (typeof remarkOptions)[number]["value"]
  | "demo"
  | "correction_in"
  | "correction_out"
  | "free_in"
  | "loss_out"
  // 과거 A/S 출고 이력 수정·표시용으로만 유지하며 신규 선택지에는 노출하지 않습니다.
  | "as_exchange_out";

const discountOptions = [
  // `name`은 출고 이력과 계산식에 저장되는 기존 할인명을 유지한다.
  // 버튼에서만 짧은 이름을 사용한다.
  { value: "special", name: "특별할인", buttonName: "특별" },
  { value: "transfer", name: "이체할인", buttonName: "이체" },
  { value: "cash", name: "현금할인", buttonName: "현금" },
] as const;

type DiscountOptionValue = (typeof discountOptions)[number]["value"];

const discountButtonNames: Record<DiscountOptionValue, string> = {
  special: "특별",
  transfer: "이체",
  cash: "현금",
};
type DeliveryMethod = "store_visit" | "parcel" | "delivery";
type DeliveryType = "agency" | "self" | "customer_quick";

type DraftStampLogLine = StampLogItem & {
  id: string;
  itemCategoryName?: string | null;
};

export type StampLogValue = {
  note: string;
  paymentType: PaymentTypeEnumType["value"];
  paymentTypeName: string;
  amount: number;
  logMeta: StampLogMeta;
  storeName: StoreTypeEnumType["value"];
  storeLabel: string;
  finalAmount: number;
  finalAmountExpression: string;
  couponUse?: {
    quantity: number;
    breathType: BreathTypeEnumType["value"];
    saleKind?: "event" | "basic";
    customMemo?: string;
  };
};

export type StampLogFormInitialValue = {
  paymentType?: PaymentTypeEnumType["value"];
  storeName?: StoreTypeEnumType["value"];
  amount?: number;
  logMeta?: StampLogMeta | null;
};

const formatAmount = (value: number) => value.toLocaleString("ko-KR");
const parseSignedAmount = (value: string) => {
  if (value === "" || value === "-") return 0;

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const getOutboundRuleType = (
  remarkType: RemarkOptionValue,
): OutboundMemoRuleOutboundType => {
  if (
    remarkType === "exchange_in" ||
    remarkType === "exchange_out" ||
    remarkType === "as_exchange_out"
  ) {
    return remarkType === "as_exchange_out" ? "exchange_out" : remarkType;
  }
  if (remarkType === "service" || remarkType === "price_adjust") {
    return remarkType;
  }
  return "standard";
};

export default function StampLogForm({
  onChange,
  initialValue,
  isEditMode = false,
  isStampAmountEditable = true,
  layout = "stacked",
  leftPanelExtra,
  rightPanelExtra,
  step,
  onValidityChange,
  reservationSlot,
  transferPayerSlot,
  stepOneReservationSlot,
  stepOneAfterPaymentSlot,
  hasSelectedShipmentTiming = true,
  showStampAccrual = true,
  xCustomerName,
  xPhoneLastDigits,
  xCustomerGender,
  customerMode = "normal",
  currentStampCount = 0,
  customerAddress,
  customerSummary,
  transferPayerName = "",
  sameCustomerTransfer = false,
  onTransferPaymentSelectedChange,
  compactStepOneSpacing = false,
  hideRemoteDeliveryMethods = false,
  showFinalItemList = false,
  autoCheckFinalReviewItems = false,
  onFinalReviewAcknowledgedChange,
}: {
  onChange: (value: StampLogValue | null) => void;
  initialValue?: StampLogFormInitialValue;
  isEditMode?: boolean;
  isStampAmountEditable?: boolean;
  /**
   * 'stacked' (기본): 기존처럼 모든 섹션을 한 줄로 쌓아서 표시
   * 'split': 매장명/결제유형/스탬프개수/할인은 좌측, 품목/금액/특이사항은 우측 2단 레이아웃
   */
  layout?: "stacked" | "split";
  /** layout이 'split'일 때 좌측 패널 최상단에 렌더링할 요소 (예: 대상 고객 카드) */
  leftPanelExtra?: React.ReactNode;
  /** layout이 'split'일 때 우측 패널 최하단에 렌더링할 요소 (예: 출고 예약 토글) */
  rightPanelExtra?: React.ReactNode;
  /**
   * layout이 'split'일 때만 사용. 값이 있으면 2단 레이아웃 대신 스텝별 필드만 노출:
   * 1 → 매장명/결제유형/스탬프개수, 2 → 품목선택/품목목록/할인/금액/특이사항
   * (내부 상태 보존을 위해 컴포넌트는 계속 마운트된 채로 CSS로만 숨김)
   */
  step?: 1 | 2 | 3;
  /** paymentType, 품목 선택 여부가 바뀔 때마다 호출 (스텝 이동 가능 여부 판단용) */
  onValidityChange?: (info: {
    hasPaymentType: boolean;
    hasItems: boolean;
    hasDeliveryInfo: boolean;
    hasCompletedBasicSequence: boolean;
    hasValidCouponSelection: boolean;
    couponValidationMessage: string;
  }) => void;
  /** step 모드에서 2번 스텝의 출고 특이사항 입력 오른쪽에 함께 렌더링할 요소 (예: 출고 예약 토글) */
  reservationSlot?: React.ReactNode;
  /** 일반 고객 이체 시 2단계 고객 정보 자리에 표시할 이체자명 확인 UI */
  transferPayerSlot?: React.ReactNode;
  /** step 1 기본정보에 표시할 출고일 선택 UI */
  stepOneReservationSlot?: React.ReactNode;
  /** step 1 결제 정보 바로 다음에 표시할 추가 UI */
  stepOneAfterPaymentSlot?: React.ReactNode;
  /** 출고일 선택 전에는 스탬프 적립 행을 숨김 */
  hasSelectedShipmentTiming?: boolean;
  /** 미적립 고객의 출고 처리에서는 스탬프 적립 행을 숨김 */
  showStampAccrual?: boolean;
  xCustomerName?: string;
  xPhoneLastDigits?: string;
  xCustomerGender?: "male" | "female";
  customerMode?: CustomerMode;
  currentStampCount?: number;
  customerAddress?: string | null;
  /** step 1 상단 여백을 대상 고객 카드와 가까운 간격으로 표시 */
  compactStepOneSpacing?: boolean;
  /** X남자/X여자 출고 추가에서는 매장방문만 선택 가능 */
  hideRemoteDeliveryMethods?: boolean;
  /** 최종 확인에서 상단 정보 확인 후 품목표를 표시한다. */
  showFinalItemList?: boolean;
  /** 변경 없는 출고 수정은 기존 품목표를 이미 확인한 상태로 표시한다. */
  autoCheckFinalReviewItems?: boolean;
  onFinalReviewAcknowledgedChange?: (value: boolean) => void;
  customerSummary?: {
    name: string;
    phone: string;
    address?: string | null;
    note?: string | null;
  };
  /** 일반 고객 이체자명은 모달의 대상 고객 정보 카드에서 제어한다. */
  transferPayerName?: string;
  sameCustomerTransfer?: boolean;
  onTransferPaymentSelectedChange?: (value: boolean) => void;
}) {
  const [paymentType, setPaymentType] = useState<
    PaymentTypeEnumType["value"] | ""
  >(initialValue?.paymentType ?? "");
  const [amount, setAmount] = useState<number>(
    customerMode === "x" ? 0 : (initialValue?.amount ?? 0),
  );
  const initialCouponUse = initialValue?.logMeta?.couponUse;
  const [useCouponAfterShipment, setUseCouponAfterShipment] = useState(
    Boolean(initialCouponUse),
  );
  const [couponUseQuantity, setCouponUseQuantity] = useState<number>(
    initialCouponUse?.quantity ?? 1,
  );
  const [couponBreathType, setCouponBreathType] = useState<
    BreathTypeEnumType["value"] | ""
  >(initialCouponUse?.breathType ?? "");
  const [couponCustomMemo] = useState(
    initialCouponUse?.customMemo ?? "",
  );
  const [isCouponEditOpen, setIsCouponEditOpen] = useState(false);
  const [couponEditDraft, setCouponEditDraft] = useState<{
    quantity: number;
    breathType: BreathTypeEnumType["value"];
    saleKind: LiquidKind;
  } | null>(null);
  useEffect(() => {
    document.documentElement.classList.toggle(
      "coupon-edit-popover-open",
      isCouponEditOpen,
    );
    return () => {
      document.documentElement.classList.remove("coupon-edit-popover-open");
    };
  }, [isCouponEditOpen]);
  const remainingStampCount = Math.max(
    0,
    currentStampCount +
      amount -
      (isEditMode && useCouponAfterShipment ? couponUseQuantity * 10 : 0),
  );
  const [couponSaleKind, setCouponSaleKind] = useState<LiquidKind>(initialCouponUse?.saleKind ?? "event");
  const maxCouponUseQuantity = Math.floor((currentStampCount + amount) / 10);
  const canStartCouponUseInEdit =
    isEditMode &&
    customerMode === "normal" &&
    currentStampCount + amount >= 10;
  const couponUseDisplay = initialCouponUse ? getCouponUsageNote(initialCouponUse) : "";
  const currentCouponUseDisplay = couponBreathType
    ? getCouponUsageNote({
        quantity: couponUseQuantity,
        breathType: couponBreathType,
        saleKind: couponSaleKind,
      })
    : couponUseDisplay;
  useEffect(() => {
    if (!isEditMode && currentStampCount + amount < 10) {
      setUseCouponAfterShipment(false);
    }
  }, [amount, currentStampCount, isEditMode]);
  useEffect(() => {
    if (!isEditMode && maxCouponUseQuantity >= 1) {
      setCouponUseQuantity((quantity) =>
        Math.min(Math.max(1, quantity), maxCouponUseQuantity),
      );
    }
  }, [maxCouponUseQuantity, isEditMode]);
  const [paymentMode, setPaymentMode] = useState<"single" | "split" | "remark" | "">(
    initialValue?.logMeta?.payments?.length
      ? "split"
      : initialValue?.paymentType === PaymentTypeEnum.SHIPMENT_REMARK.value
        ? "remark"
        : initialValue?.paymentType
          ? "single"
        : !isEditMode && customerMode === "normal" && layout === "split" && step
          ? ""
          : "single",
  );
  const [splitPayments, setSplitPayments] = useState<
    Array<{
      paymentType: PaymentTypeEnumType["value"];
      paymentTypeName: string;
      amount: number;
    }>
  >(initialValue?.logMeta?.payments ?? []);
  const [storeName, setStoreName] = useState<StoreTypeEnumType["value"]>(
    initialValue?.storeName ?? StoreTypeEnum.OVAPE.value,
  );
  const [deliveryMethod, setDeliveryMethod] = useState<DeliveryMethod>(
    initialValue?.logMeta?.deliveryMethod ?? "store_visit",
  );
  const [deliveryType, setDeliveryType] = useState<DeliveryType | "">(
    initialValue?.logMeta?.deliveryType ??
      (initialValue?.logMeta?.deliveryMethod === "delivery" ? "agency" : ""),
  );
  const [parcelCarrier, setParcelCarrier] = useState(
    initialValue?.logMeta?.parcelCarrier ?? "",
  );
  const [hasConfirmedStore, setHasConfirmedStore] = useState(
    isEditMode || customerMode !== "normal" || layout !== "split" || !step || Boolean(initialValue),
  );
  const [hasConfirmedDeliveryMethod, setHasConfirmedDeliveryMethod] = useState(
    Boolean(initialValue) || hideRemoteDeliveryMethods,
  );
  const [deliveryAddressSource, setDeliveryAddressSource] = useState<
    "registered" | "new"
  >(initialValue?.logMeta?.deliveryAddressSource ?? "new");
  const [deliveryAddress, setDeliveryAddress] = useState(
    initialValue?.logMeta?.deliveryAddress ?? "",
  );
  const [parcelFeeInput, setParcelFeeInput] = useState(
    initialValue?.logMeta?.deliveryMethod === "parcel" &&
      initialValue.logMeta.deliveryFee !== undefined
      ? String(initialValue.logMeta.deliveryFee)
      : "",
  );
  const [agencyFeeInput, setAgencyFeeInput] = useState(
    initialValue?.logMeta?.deliveryMethod === "delivery" &&
      (initialValue.logMeta.deliveryBaseFee !== undefined ||
        initialValue.logMeta.deliveryFee !== undefined)
      ? String(
          initialValue.logMeta.deliveryBaseFee ??
            initialValue.logMeta.deliveryFee,
        )
      : "",
  );
  const deliveryFeeInput =
    deliveryMethod === "parcel"
      ? parcelFeeInput
      : deliveryMethod === "delivery"
        ? agencyFeeInput
        : "";
  const setDeliveryFeeInput = (value: string) => {
    if (deliveryMethod === "parcel") {
      setParcelFeeInput(value);
    } else if (deliveryMethod === "delivery") {
      setAgencyFeeInput(value);
    }
  };
  const deliveryFee = deliveryFeeInput === "" ? 0 : Number(deliveryFeeInput);
  const usesLegacyDeliveryFee =
    initialValue?.logMeta?.deliveryMethod === "delivery" &&
    initialValue.logMeta.deliveryBaseFee === undefined &&
    initialValue.logMeta.deliveryFee !== undefined;
  const [itemSearch, setItemSearch] = useState("");
  const [debouncedItemSearch, setDebouncedItemSearch] = useState("");
  const [selectedItem, setSelectedItem] = useState<ItemType | null>(null);
  const [showItemResults, setShowItemResults] = useState(false);
  const [quantity, setQuantity] = useState(1);
  const [remarkType, setRemarkType] = useState<RemarkOptionValue>("");
  const [customRemark, setCustomRemark] = useState("");
  const [exchangeMemo, setExchangeMemo] = useState("");
  const [exchangeSaleSource, setExchangeSaleSource] = useState("");
  const [adjustmentCostSource, setAdjustmentCostSource] = useState("");
  const [adjustmentUnitCost, setAdjustmentUnitCost] = useState("");
  const [exchangeAdditionalAmount, setExchangeAdditionalAmount] = useState("");
  const [priceAdjustAmount, setPriceAdjustAmount] = useState("0");
  const [priceAdjustMemo, setPriceAdjustMemo] = useState("");
  const [operationMemo, setOperationMemo] = useState("");
  const [adjustmentReason, setAdjustmentReason] = useState<
    "correction" | "damage" | "loss" | "disposal"
  >("correction");
  const [editingLineId, setEditingLineId] = useState<string | null>(null);
  const [recentlySavedLineId, setRecentlySavedLineId] = useState<string | null>(null);
  const [draftLines, setDraftLines] = useState<DraftStampLogLine[]>(
    () =>
      initialValue?.logMeta?.items?.map((item, index) => ({
        ...item,
        lineText: item.lineText.replace(/\(서비스\((.*?)\)\)/g, "(서비스,$1)"),
        id: `${item.itemId}-${index}`,
      })) ?? [],
  );
  const initialLiquidCompositionRef = useRef(
    (initialValue?.logMeta?.items ?? [])
      .map((item) => `${item.itemId}:${item.quantity}:${item.liquidSaleKind ?? ""}:${item.outboundRuleType ?? ""}`)
      .sort()
      .join("|")
  );
  const [editLiquidPriceMode, setEditLiquidPriceMode] = useState<"saved" | "current">("saved");
  const exchangeSaleOptionsQuery = useQuery({
    queryKey: [
      "customer-exchange-sale-options",
      customerSummary?.name,
      customerSummary?.phone,
      selectedItem?.item_name,
    ],
    queryFn: () =>
      getCustomerExchangeSaleOptions({
        customerName: customerSummary?.name ?? "",
        customerPhone: customerSummary?.phone ?? "",
        itemName: selectedItem?.item_name ?? "",
      }),
    enabled:
      remarkType === "exchange_in" &&
      Boolean(
        customerSummary?.name &&
        customerSummary?.phone &&
        selectedItem?.item_name,
      ),
  });
  const adjustmentCostOptionsQuery = useQuery({
    queryKey: ["adjustment-in-cost-options", selectedItem?.item_name],
    queryFn: () => getAdjustmentInCostOptions(selectedItem?.item_name ?? ""),
    enabled:
      (remarkType === "correction_in" || remarkType === "free_in") &&
      Boolean(selectedItem?.item_name),
  });
  const [discountType, setDiscountType] = useState<DiscountOptionValue | "">(
    () => {
      const initialDiscountType = initialValue?.logMeta?.discount?.type;
      return discountOptions.some(
        (option) => option.value === initialDiscountType,
      )
        ? (initialDiscountType as DiscountOptionValue)
        : "";
    },
  );
  const [discountAmount, setDiscountAmount] = useState(
    initialValue?.logMeta?.discount?.amount ?? 0,
  );
  const [extraNote, setExtraNote] = useState(
    initialValue?.logMeta?.extraNote ?? "",
  );
  const itemSearchRef = useRef<HTMLDivElement>(null);
  const itemSelectionRef = useRef<HTMLDivElement>(null);
  const lineRefs = useRef(new Map<string, HTMLElement>());
  const previousLineRectsRef = useRef(new Map<string, DOMRect>());

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      setDebouncedItemSearch(itemSearch.trim());
    }, 250);

    return () => window.clearTimeout(timeoutId);
  }, [itemSearch]);

  const itemSearchQuery = useQuery({
    queryKey: [
      ...itemKeys.search(debouncedItemSearch),
      "outbound",
      "with-stock",
    ],
    queryFn: () => searchOutboundItems(debouncedItemSearch),
    enabled: debouncedItemSearch.length > 0,
    staleTime: 0,
    refetchOnMount: "always",
    refetchInterval: showItemResults && !selectedItem ? 15000 : false,
  });
  const liquidRulesQuery = useQuery({ queryKey: liquidSalePriceRuleKey, queryFn: getLiquidSalePriceRules });
  const liquidExtraPricesQuery = useQuery({ queryKey: liquidSaleExtraBottlePriceKey, queryFn: getLiquidSaleExtraBottlePrices });
  const items = itemSearchQuery.data ?? [];
  const isItemsLoading = itemSearchQuery.isPending;
  const isItemsFetching = itemSearchQuery.isFetching;
  const isItemSearchPending =
    itemSearch.trim().length > 0 &&
    (itemSearch.trim() !== debouncedItemSearch ||
      (isItemsFetching && !itemSearchQuery.data));
  const canShowItemSearchResults =
    itemSearch.trim() === debouncedItemSearch &&
    !isItemSearchPending &&
    !itemSearchQuery.isError;
  const { rules: outboundMemoRules, isError: isOutboundMemoRulesError } =
    useOutboundMemoRules();

  const paymentTypeOptions = paymentTypesByStore[storeName];
  const isNonSalesSpecialCustomer =
    customerMode === "demo" || customerMode === "adjustment";
  const usesStandardSalesFlow =
    customerMode === "normal" || customerMode === "x";
  const baseVisibleRemarkOptions =
    customerMode === "adjustment"
      ? ([
          { value: "correction_in", name: "재고조정-정정 입고" },
          { value: "correction_out", name: "재고조정-정정 출고" },
          { value: "free_in", name: "재고조정-무상 입고" },
          { value: "loss_out", name: "재고조정-손실 출고" },
        ] as const)
      : customerMode === "demo"
        ? ([{ value: "demo", name: "시연용" }] as const)
        : remarkOptions;
  const visibleRemarkOptions =
    customerMode === "x"
      ? baseVisibleRemarkOptions.filter(
          (option) =>
            option.value !== "exchange_in" && option.value !== "exchange_out",
        )
      : baseVisibleRemarkOptions;
  const getMemoRulesForItem = (
    item: ItemType | null,
    outboundType: OutboundMemoRuleOutboundType,
  ): OutboundMemoRule[] => {
    if (!item || !usesStandardSalesFlow) return [];

    const itemRules = outboundMemoRules.filter(
      (rule) =>
        rule.is_active &&
        (rule.applicable_outbound_types?.length
          ? rule.applicable_outbound_types
          : [
              "standard",
              "service",
              "exchange_in",
              "exchange_out",
              "price_adjust",
            ]
        ).includes(outboundType) &&
        rule.target_type === "item" &&
        String(rule.item_id) === String(item.id),
    );
    if (itemRules.length) return itemRules;

    return outboundMemoRules.filter(
      (rule) =>
        rule.is_active &&
        (rule.applicable_outbound_types?.length
          ? rule.applicable_outbound_types
          : [
              "standard",
              "service",
              "exchange_in",
              "exchange_out",
              "price_adjust",
            ]
        ).includes(outboundType) &&
        rule.target_type === "category" &&
        (String(rule.category_id) === String(item.category_id) ||
          (Boolean(rule.item_categories?.name) &&
            rule.item_categories?.name === item.item_categories?.name)),
    );
  };
  const selectedOutboundRuleType = getOutboundRuleType(remarkType);
  const selectedMemoRules = getMemoRulesForItem(
    selectedItem,
    selectedOutboundRuleType,
  );
  const usesLegacyDeviceMemoRule =
    isOutboundMemoRulesError &&
    selectedItem?.item_categories?.name.trim() === "기기";
  const selectedMemoMessages = usesLegacyDeviceMemoRule
    ? ["박스 매장 보관 유무를 적어주세요."]
    : selectedMemoRules.map((rule) => rule.message);
  const selectedMemoPlaceholder = usesLegacyDeviceMemoRule
    ? "박스 매장 보관 유무를 적어주세요."
    : (selectedMemoRules[0]?.placeholder_message ??
      selectedMemoRules[0]?.message);
  const isSelectedMemoRequired = selectedMemoRules.some(
    (rule) => rule.is_required,
  );
  const selectedRuleMemo =
    selectedOutboundRuleType === "exchange_in" ||
    selectedOutboundRuleType === "exchange_out"
      ? exchangeMemo
      : selectedOutboundRuleType === "price_adjust"
        ? priceAdjustMemo
        : customRemark;
  const isStandardSaleLine = (line: DraftStampLogLine) => !line.outboundRuleType || line.outboundRuleType === "standard";
  const liquidSortOrder: Record<string, number> = {
    mtl_event: 0,
    mtl_basic: 1,
    dtl_event: 2,
    dtl_basic: 3,
  };
  const getLineDisplayGroup = (line: DraftStampLogLine) => {
    if (line.itemCategoryName?.trim() === "기기") return 0;
    if (isStandardSaleLine(line) && line.liquidSaleKind) return 1;
    return 2;
  };
  const isLiquidAutoSaleEligible = usesStandardSalesFlow && draftLines.length > 0;
  const automaticLiquidLines = draftLines.filter(isStandardSaleLine);
  const liquidCoupon = useCouponAfterShipment && (couponBreathType === BreathTypeEnum.MTL.value || couponBreathType === BreathTypeEnum.DTL.value)
    ? { breathType: couponBreathType === BreathTypeEnum.MTL.value ? "mtl" as const : "dtl" as const, saleKind: couponSaleKind, quantity: couponUseQuantity }
    : undefined;
  let liquidSaleCalculation: ReturnType<typeof calculateLiquidSale> | undefined;
  // 쿠폰 사용을 선택한 직후에는 아직 출고 품목을 고르는 단계다. 품목이 없는
  // 상태까지 쿠폰 대상 액상 부족으로 판단하면, 쿠폰이 실제 적용되기 전부터
  // 잘못된 부족 안내가 노출된다.
  let liquidSaleError = isLiquidAutoSaleEligible
    ? getLiquidCouponValidationError(automaticLiquidLines, liquidCoupon)
    : "";
  if (!liquidSaleError && isLiquidAutoSaleEligible && !liquidRulesQuery.isPending && !liquidExtraPricesQuery.isPending) {
    try { liquidSaleCalculation = calculateLiquidSale(automaticLiquidLines, liquidRulesQuery.data ?? [], liquidExtraPricesQuery.data ?? [], liquidCoupon); }
    catch (error) { liquidSaleError = error instanceof Error ? error.message : "액상 판매금액을 계산하지 못했습니다."; }
  }
  const liquidCompositionChanged = draftLines.map((line) => `${line.itemId}:${line.quantity}:${line.liquidSaleKind ?? ""}:${line.outboundRuleType ?? ""}`).sort().join("|") !== initialLiquidCompositionRef.current;
  const savedLiquidSale = initialValue?.logMeta?.liquidSale;
  const hasLiquidPriceChange = Boolean(isEditMode && savedLiquidSale && liquidSaleCalculation && savedLiquidSale.amount !== liquidSaleCalculation.totalAmount && !liquidCompositionChanged);
  const useSavedLiquidPrice = Boolean(isEditMode && savedLiquidSale && !liquidCompositionChanged && editLiquidPriceMode === "saved");
  const liquidAutoAmount = useSavedLiquidPrice ? savedLiquidSale!.amount : (liquidSaleCalculation?.totalAmount ?? 0);
  const liquidSaleForSave = useSavedLiquidPrice ? savedLiquidSale : liquidSaleCalculation ? {
    amount: liquidSaleCalculation.totalAmount,
    appliedRules: liquidSaleCalculation.appliedRules.map((rule) => ({ breathType: rule.breathType, label: rule.label, salePrice: rule.salePrice, count: rule.count })),
    additionalBottles: liquidSaleCalculation.additionalBottles.map((bottle) => ({ breathType: bottle.breathType, label: bottle.label, unitPrice: bottle.unitPrice, quantity: bottle.quantity })),
  } : undefined;
  const stampAccrualItems = Object.values(draftLines.reduce<Record<string, { categoryName: string; quantity: number; stampCount: number }>>((result, line) => {
    if (!line.stampCountPerItem || !isStandardSaleLine(line)) return result;
    const key = line.itemCategoryName ?? "미분류";
    const current = result[key] ?? { categoryName: key, quantity: 0, stampCount: line.stampCountPerItem };
    current.quantity += line.quantity; result[key] = current; return result;
  }, {}));
  const stampAccrualMaximum = stampAccrualItems.reduce((sum, item) => sum + item.quantity * item.stampCount, 0) - (useCouponAfterShipment ? couponUseQuantity : 0);
  const itemTotalAmount = draftLines.reduce((sum, line) => sum + (isStandardSaleLine(line) && line.liquidSaleKind ? 0 : line.amount), 0);
  const totalAmount = itemTotalAmount + liquidAutoAmount;
  const discountLabel = discountOptions.find(
    (option) => option.value === discountType,
  )?.name;
  const activeDiscountAmount = discountLabel ? discountAmount : 0;
  const activeDeliveryFee =
    deliveryMethod === "store_visit"
      ? 0
      : deliveryMethod === "delivery" &&
          deliveryType === "agency" &&
          deliveryFee > 0 &&
          !usesLegacyDeliveryFee
        ? deliveryFee + Math.round(deliveryFee * 0.1) + 200
        : deliveryMethod === "delivery" && deliveryType !== "agency"
          ? 0
          : deliveryFee;
  const discountTag =
    discountLabel && activeDiscountAmount > 0
      ? `${discountLabel}${activeDiscountAmount}`
      : "";
  const discountLine = discountTag ? `${discountTag})` : "";
  const deliveryFeeLabel =
    deliveryMethod === "parcel"
      ? "택배"
      : deliveryMethod === "delivery"
        ? deliveryType === "agency"
          ? "배달대행비"
          : ""
        : "";
  const deliveryFeeTag =
    deliveryFeeLabel && activeDeliveryFee > 0
      ? `${
          deliveryMethod === "parcel" && parcelCarrier.trim()
            ? parcelCarrier.trim()
            : ""
        }${deliveryFeeLabel}${activeDeliveryFee}`
      : "";
  const deliveryTypeTag =
    deliveryMethod !== "delivery"
      ? ""
      : deliveryType === "self"
        ? "자체배달"
        : deliveryType === "customer_quick"
          ? "손님이 퀵부르심"
          : "";
  const transactionTags = [discountTag, deliveryFeeTag, deliveryTypeTag].filter(
    Boolean,
  );
  const transactionNote =
    transactionTags.length > 0 ? `(${transactionTags.join(",")})` : "";
  const itemNote = draftLines.map((line) => line.lineText).join(", ");
  const generatedNote = [transactionNote, itemNote].filter(Boolean).join(" ");
  const finalAmount = totalAmount - activeDiscountAmount;
  const splitPaymentTotal = splitPayments.reduce(
    (sum, payment) => sum + payment.amount,
    0,
  );
  const splitPaymentDifference = finalAmount - splitPaymentTotal;
  const hasAmountForEverySplitPayment =
    splitPayments.length >= 2 &&
    splitPayments.every((payment) => payment.amount >= 1);
  const splitPaymentMatches =
    hasAmountForEverySplitPayment && splitPaymentDifference === 0;
  const amountExpression = [...draftLines
    .map((line) => formatAmount(line.amount))
    , ...(liquidAutoAmount > 0 ? [formatAmount(liquidAutoAmount)] : [])].join(" + ");
  const finalAmountExpression = [
    amountExpression || "0",
    activeDiscountAmount > 0 ? `- ${formatAmount(activeDiscountAmount)}` : "",
  ]
    .filter(Boolean)
    .join(" ");
  const hasSelectedSplitPayments = splitPayments.length >= 2;
  const isTransferPaymentSelected =
    paymentMode === "single"
      ? [
          "transfer",
          "transfer_cash_receipt",
          "egu_transfer",
          "egu_transfer_cash_receipt",
        ].includes(paymentType)
      : splitPayments.some((payment) =>
          [
            "transfer",
            "transfer_cash_receipt",
            "egu_transfer",
            "egu_transfer_cash_receipt",
          ].includes(payment.paymentType),
        );
  const isSameCustomerSelected =
    sameCustomerTransfer ||
    Boolean(
      transferPayerName.trim() &&
      customerSummary?.name?.trim() &&
      transferPayerName.trim() === customerSummary.name.trim(),
    );

  useEffect(() => {
    onTransferPaymentSelectedChange?.(
      isTransferPaymentSelected && customerMode === "normal",
    );
  }, [
    customerMode,
    isTransferPaymentSelected,
    onTransferPaymentSelectedChange,
  ]);
  const hasValidPayment =
    paymentMode === "remark"
      ? true
      : paymentMode === "split"
        ? hasSelectedSplitPayments
        : paymentMode === "single" && paymentType !== "";
  const selectedPaymentTypes =
    paymentMode === "split"
      ? splitPayments.map((payment) => payment.paymentType)
      : paymentType
        ? [paymentType]
        : [];
  const canUseTransferDiscount = selectedPaymentTypes.some(
    (value) =>
      value === PaymentTypeEnum.TRANSFER.value ||
      value === PaymentTypeEnum.EGU_TRANSFER.value ||
      value === PaymentTypeEnum.EGU_TRANSFER_CASH_RECEIPT.value ||
      value === PaymentTypeEnum.TRANSFER_CASH_RECEIPT.value,
  );
  const canUseCashDiscount = selectedPaymentTypes.some(
    (value) =>
      value === PaymentTypeEnum.CASH.value ||
      value === PaymentTypeEnum.EGU_CASH.value ||
      value === PaymentTypeEnum.CASH_RECEIPT.value ||
      value === PaymentTypeEnum.EGU_CASH_RECEIPT.value,
  );
  const hasValidDeliveryInfo =
    deliveryMethod === "store_visit" ||
    (deliveryAddress.trim().length > 0 &&
      (deliveryMethod === "parcel"
        ? deliveryFeeInput !== "" && parcelCarrier.trim().length > 0
        : deliveryType !== "" &&
          (deliveryType !== "agency" || deliveryFeeInput !== "")));
  const hasValidCouponSelection =
    !useCouponAfterShipment ||
    (couponUseQuantity >= 1 &&
      couponBreathType !== "" &&
      !liquidSaleError &&
      // 기존 쿠폰을 그대로 둔 메모·결제정보 수정은 이후 이력의 스탬프 변동과
      // 무관하게 허용한다. 쿠폰 장수·분류를 바꾼 경우에는 현재 수정 후 잔여
      // 스탬프 범위 안에서만 저장하도록 막는다.
      (isEditMode &&
      initialCouponUse &&
      couponUseQuantity === initialCouponUse.quantity &&
      couponBreathType === initialCouponUse.breathType &&
      couponSaleKind === (initialCouponUse.saleKind ?? "event")
        ? true
        : couponUseQuantity * 10 <= currentStampCount + amount));

  useEffect(() => {
    if (!isNonSalesSpecialCustomer) return;
    setPaymentType(PaymentTypeEnum.SHIPMENT_REMARK.value);
    setAmount(0);
    setDiscountType("");
    setDiscountAmount(0);
  }, [isNonSalesSpecialCustomer]);

  useEffect(() => {
    if (
      (discountType === "transfer" && !canUseTransferDiscount) ||
      (discountType === "cash" && !canUseCashDiscount)
    ) {
      setDiscountType("");
    }
  }, [discountType, canUseTransferDiscount, canUseCashDiscount]);

  useEffect(() => {
    if (customerMode === "x") { setAmount(0); setUseCouponAfterShipment(false); }
  }, [customerMode]);

  useEffect(() => {
    if (customerMode === "demo") setRemarkType("demo");
  }, [customerMode]);

  const resetLineInputs = () => {
    setItemSearch("");
    setSelectedItem(null);
    setShowItemResults(false);
    setQuantity(1);
    setRemarkType(customerMode === "demo" ? "demo" : "");
    setCustomRemark("");
    setExchangeMemo("");
    setExchangeSaleSource("");
    setAdjustmentCostSource("");
    setAdjustmentUnitCost("");
    setExchangeAdditionalAmount("");
    setPriceAdjustAmount("0");
    setPriceAdjustMemo("");
    setOperationMemo("");
    setAdjustmentReason("correction");
    setEditingLineId(null);
  };

  const getItemLabel = (item: ItemType) => {
    return item.item_name;
  };

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        itemSearchRef.current &&
        !itemSearchRef.current.contains(event.target as Node)
      ) {
        setShowItemResults(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    if (!selectedItem && itemSearch.trim()) {
      setShowItemResults(true);
    }
  }, [itemSearch, selectedItem]);

  // 결제 정보가 유효하면 품목이 없어도 요약 표시용 현재 값을 전달합니다.
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    if (!hasValidPayment) {
      onChangeRef.current(null);
      return;
    }

    const logMeta: StampLogMeta = {
      storeName,
      totalAmount: finalAmount,
      extraNote: extraNote.trim() || undefined,
      outboundMemoRemark: customerMode === "normal",
      xCustomerName:
        customerMode === "x" ? xCustomerName?.trim() || undefined : undefined,
      xPhoneLastDigits:
        customerMode === "x"
          ? xPhoneLastDigits?.trim() || undefined
          : undefined,
      xCustomerGender: customerMode === "x" ? xCustomerGender : undefined,
      transferPayerName:
        isTransferPaymentSelected && customerMode !== "x"
          ? (isSameCustomerSelected
              ? customerSummary?.name?.trim()
              : transferPayerName.trim()) || undefined
          : customerMode === "x"
            ? xCustomerName?.trim() || undefined
            : undefined,
      deliveryMethod,
      deliveryType:
        deliveryMethod === "delivery" ? deliveryType || undefined : undefined,
      parcelCarrier:
        deliveryMethod === "parcel"
          ? parcelCarrier.trim() || undefined
          : undefined,
      deliveryAddressSource:
        deliveryMethod === "store_visit" ? undefined : deliveryAddressSource,
      deliveryAddress:
        deliveryMethod === "store_visit"
          ? undefined
          : deliveryAddress.trim() || undefined,
      deliveryFee:
        deliveryMethod === "parcel" ||
        (deliveryMethod === "delivery" && deliveryType === "agency")
          ? activeDeliveryFee
          : undefined,
      deliveryBaseFee:
        deliveryMethod === "delivery" &&
        deliveryType === "agency" &&
        !usesLegacyDeliveryFee
          ? deliveryFee
          : undefined,
      payments:
        paymentMode === "split" && hasSelectedSplitPayments
          ? splitPayments
          : undefined,
      discount:
        discountLabel && activeDiscountAmount > 0
          ? {
              type: discountType,
              name: discountLabel,
              amount: activeDiscountAmount,
              lineText: discountLine,
            }
          : undefined,
      items: draftLines.map((line) => ({
        itemId: line.itemId,
        itemName: line.itemName,
        itemCategoryName: line.itemCategoryName,
        liquidSaleKind: line.liquidSaleKind,
        outboundRuleType: line.outboundRuleType,
        stampCountPerItem: line.stampCountPerItem,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        adjustedUnitPrice: line.adjustedUnitPrice,
        amount: line.amount,
        remark: line.remark,
        lineText: line.lineText,
        inventoryAction: line.inventoryAction,
        costSourceSaleLogId: line.costSourceSaleLogId,
        costSourceSaleLineIndex: line.costSourceSaleLineIndex,
        adjustmentCostSourceReceiptLineId:
          line.adjustmentCostSourceReceiptLineId,
        adjustmentUnitCost: line.adjustmentUnitCost,
        adjustmentReason: line.adjustmentReason,
        adjustmentType: line.adjustmentType,
        exchangeAdditionalAmount: line.exchangeAdditionalAmount,
      })),
      couponUse:
        useCouponAfterShipment && couponBreathType
          ? {
              quantity: couponUseQuantity,
              breathType: couponBreathType,
              saleKind: couponSaleKind,
            }
          : undefined,
      liquidSale: liquidSaleForSave,
      stampAccrual: customerMode === "normal" && showStampAccrual && usesStandardSalesFlow ? { maximum: Math.max(0, stampAccrualMaximum), items: stampAccrualItems, couponQuantity: useCouponAfterShipment ? couponUseQuantity : 0 } : undefined,
    };

    onChangeRef.current({
      note: generatedNote,
      paymentType:
        paymentMode === "remark"
          ? PaymentTypeEnum.SHIPMENT_REMARK.value
          : paymentMode === "split"
            ? splitPayments[0].paymentType
            : (paymentType as PaymentTypeEnumType["value"]),
      paymentTypeName:
        paymentMode === "remark"
          ? PaymentTypeEnum.SHIPMENT_REMARK.name
          : paymentMode === "split"
            ? "분할결제"
            : (paymentTypeOptions.find((o) => o.value === paymentType)?.name ??
              ""),
      amount,
      logMeta,
      storeName,
      storeLabel:
        Object.values(StoreTypeEnum).find((o) => o.value === storeName)?.name ??
        "",
      finalAmount,
      finalAmountExpression,
      couponUse:
        useCouponAfterShipment && couponBreathType
          ? {
              quantity: couponUseQuantity,
              breathType: couponBreathType,
              saleKind: couponSaleKind,
            }
          : undefined,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    paymentType,
    draftLines,
    storeName,
    deliveryMethod,
    deliveryType,
    parcelCarrier,
    deliveryAddressSource,
    deliveryAddress,
    deliveryFee,
    activeDeliveryFee,
    deliveryFeeTag,
    transactionNote,
    amount,
    finalAmount,
    finalAmountExpression,
    generatedNote,
    discountLabel,
    activeDiscountAmount,
    discountType,
    discountLine,
    extraNote,
    xCustomerName,
    xPhoneLastDigits,
    customerMode,
    paymentMode,
    splitPayments,
    transferPayerName,
    sameCustomerTransfer,
    isSameCustomerSelected,
    hasValidPayment,
    hasSelectedSplitPayments,
    useCouponAfterShipment,
    couponUseQuantity,
    couponBreathType,
    couponCustomMemo,
  ]);

  // 스텝 UI에서 "다음" 버튼 활성화 여부를 부모가 판단할 수 있도록 알림
  const onValidityChangeRef = useRef(onValidityChange);
  onValidityChangeRef.current = onValidityChange;

  useEffect(() => {
    onValidityChangeRef.current?.({
      hasPaymentType: hasValidPayment,
      hasItems: draftLines.length > 0,
      hasDeliveryInfo: hasValidDeliveryInfo,
      hasValidCouponSelection,
      couponValidationMessage: liquidSaleError,
      hasCompletedBasicSequence:
        hasConfirmedStore &&
        hasConfirmedDeliveryMethod &&
        hasValidDeliveryInfo &&
        hasValidPayment &&
        hasValidCouponSelection,
    });
  }, [
    hasValidPayment,
    hasValidDeliveryInfo,
    hasConfirmedStore,
    hasConfirmedDeliveryMethod,
    draftLines,
    hasValidCouponSelection,
    liquidSaleError,
  ]);

  const stepOneDeliveryRef = useRef<HTMLDivElement>(null);
  const stepOnePaymentRef = useRef<HTMLDivElement>(null);
  const stepOneAfterPaymentRef = useRef<HTMLDivElement>(null);
  const stepOneReservationRef = useRef<HTMLDivElement>(null);
  const stepOneStampRef = useRef<HTMLDivElement>(null);
  const basicStepProgressRef = useRef<string | null>(null);
  useEffect(() => {
    if (layout !== "split" || step !== 1) {
      basicStepProgressRef.current = null;
      return;
    }

    const progress = [
      hasConfirmedStore,
      hasConfirmedDeliveryMethod,
      hasValidDeliveryInfo,
      hasValidPayment,
      hasValidCouponSelection,
      hasSelectedShipmentTiming,
    ].join(":");

    if (basicStepProgressRef.current === null) {
      basicStepProgressRef.current = progress;
      return;
    }
    if (basicStepProgressRef.current !== progress) {
      basicStepProgressRef.current = progress;
      const nextField = !hasConfirmedDeliveryMethod
        ? stepOneDeliveryRef.current
        : !hasValidPayment
          ? stepOnePaymentRef.current
          : !hasSelectedShipmentTiming
            ? stepOneReservationRef.current
            : showStampAccrual && customerMode !== "x"
              ? stepOneStampRef.current
              : stepOneAfterPaymentRef.current;

      // 조건부 행이 완전히 그려진 다음, 새 행의 끝까지 모달 안에 보이게 이동한다.
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          nextField?.scrollIntoView({ behavior: "smooth", block: "end" });
        });
      });
    }
  }, [
    layout,
    step,
    hasConfirmedStore,
    hasConfirmedDeliveryMethod,
    hasValidDeliveryInfo,
    hasValidPayment,
    hasValidCouponSelection,
    hasSelectedShipmentTiming,
    showStampAccrual,
    customerMode,
  ]);

  const handleItemSelect = (item: ItemType) => {
    setSelectedItem(item);
    setExchangeSaleSource("");
    setItemSearch("");
    setShowItemResults(false);
    const matchedRules = getMemoRulesForItem(
      item,
      getOutboundRuleType(remarkType),
    );
    const useLegacyRule =
      isOutboundMemoRulesError && item.item_categories?.name.trim() === "기기";
    const messages = useLegacyRule
      ? ["박스 매장 보관 유무를 적어주세요."]
      : matchedRules.map((rule) => rule.message);
    if (
      useLegacyRule ||
      matchedRules.some((rule) => rule.auto_select_memo || rule.is_required)
    ) {
      setRemarkType("custom");
    }
    if (messages.length) {
      toast(messages.join("\n"), {
        icon: "📦",
      });
    }
  };

  const handleRemarkTypeChange = (nextType: RemarkOptionValue) => {
    const matchedRules = getMemoRulesForItem(
      selectedItem,
      getOutboundRuleType(nextType),
    );
    setRemarkType(
      nextType === "" && matchedRules.some((rule) => rule.is_required)
        ? "custom"
        : nextType,
    );
    if (nextType === "loss_out" && adjustmentReason === "correction") {
      setAdjustmentReason("damage");
    }
    if (nextType === "free_in") {
      setAdjustmentUnitCost("0");
      setAdjustmentCostSource("");
    }
    if (matchedRules.length) {
      toast(matchedRules.map((rule) => rule.message).join("\n"), {
        icon: "📦",
      });
    }
  };

  const handleItemRemove = () => {
    setSelectedItem(null);
    setExchangeSaleSource("");
    setItemSearch("");
    setShowItemResults(false);
  };

  const handleAddLine = () => {
    if (!selectedItem || quantity < 1) return;
    if (isSelectedMemoRequired && !selectedRuleMemo.trim()) {
      toast.error("안내된 메모를 입력해 주세요.");
      return;
    }
    if (
      remarkType === "exchange_in" &&
      (exchangeSaleOptionsQuery.data?.length ?? 0) > 0 &&
      !exchangeSaleSource
    ) {
      toast.error("교환입고 제품의 기존 판매기록을 선택해 주세요.");
      return;
    }
    if (
      remarkType === "correction_in" &&
      (adjustmentCostOptionsQuery.data?.length ?? 0) > 0 &&
      !adjustmentCostSource &&
      adjustmentUnitCost === ""
    ) {
      toast.error("재고조정 입고 제품의 매입기록을 선택해 주세요.");
      return;
    }
    const parsedAdjustmentUnitCost = Number(adjustmentUnitCost);
    if (
      remarkType === "correction_in" &&
      adjustmentUnitCost !== "" &&
      (!Number.isInteger(parsedAdjustmentUnitCost) ||
        parsedAdjustmentUnitCost < 0)
    ) {
      toast.error("재고조정 입고 원가를 확인해 주세요.");
      return;
    }
    if (
      customerMode === "adjustment" &&
      !["correction_in", "correction_out", "free_in", "loss_out"].includes(
        remarkType,
      )
    ) {
      toast.error("재고조정-입고 또는 재고조정-출고를 선택해 주세요.");
      return;
    }

    const price = selectedItem.selling_price ?? 0;
    const adjustedPrice = parseSignedAmount(priceAdjustAmount);
    const priceAdjustmentMemo = priceAdjustMemo.trim() || "가격 조정";
    const isExchange =
      remarkType === "exchange_in" ||
      remarkType === "exchange_out" ||
      remarkType === "as_exchange_out";
    const exchangeLabel =
      remarkType === "exchange_in"
        ? "교환입고"
        : remarkType === "as_exchange_out"
          ? "A/S 교환출고"
          : "교환출고";
    const optionalOperationMemo = operationMemo.trim();
    const remark =
      customerMode === "demo"
        ? `시연용${optionalOperationMemo ? `,${optionalOperationMemo}` : ""}`
        : customerMode === "adjustment"
          ? remarkType === "correction_in"
            ? `재고조정-정정 입고${optionalOperationMemo ? `,${optionalOperationMemo}` : ""}`
            : remarkType === "correction_out"
              ? `재고조정-정정 출고${optionalOperationMemo ? `,${optionalOperationMemo}` : ""}`
              : remarkType === "free_in"
                ? `재고조정-무상 입고${optionalOperationMemo ? `,${optionalOperationMemo}` : ""}`
                : remarkType === "loss_out"
                  ? `재고조정-손실 출고${optionalOperationMemo ? `,${optionalOperationMemo}` : ""}`
                  : ""
          : isExchange
            ? `${exchangeLabel}${exchangeMemo.trim() ? `,${exchangeMemo.trim()}` : ""}`
            : remarkType === "service"
              ? `서비스${customRemark.trim() ? `(${customRemark.trim().replace(/^\((.*)\)$/, "$1")})` : ""}`
              : remarkType === "custom"
                ? customRemark.trim()
                : remarkType === "price_adjust"
                  ? priceAdjustmentMemo
                  : "";
    const isFreeRemark =
      isNonSalesSpecialCustomer || remarkType === "service" || isExchange;
    const parsedExchangeAdditionalAmount = Number(
      exchangeAdditionalAmount || 0,
    );
    const lineAmount = isFreeRemark
      ? remarkType === "exchange_out" &&
        Number.isFinite(parsedExchangeAdditionalAmount)
        ? Math.max(0, Math.floor(parsedExchangeAdditionalAmount))
        : 0
      : remarkType === "price_adjust"
        ? adjustedPrice * quantity
        : price * quantity;
    const remarkText =
      remarkType === "price_adjust"
        ? `${remark}, ${formatAmount(adjustedPrice)}원`
        : remarkType === "service"
          ? `서비스${customRemark.trim() ? `,${customRemark.trim().replace(/^\((.*)\)$/, "$1")}` : ""}`
          : remark;
    const itemUnit = selectedItem.item_categories?.is_liquid_category ? "병" : "개";
    const lineText = `${selectedItem.item_name} ${quantity}${itemUnit}${
      remarkText ? ` (${remarkText})` : ""
    }`;
    const editedLine = editingLineId
      ? draftLines.find((line) => line.id === editingLineId)
      : undefined;

    const nextLine: DraftStampLogLine = {
      id: editingLineId ?? `${selectedItem.id}-${Date.now()}`,
      itemId: selectedItem.id,
      itemName: selectedItem.item_name,
      itemCategoryName: selectedItem.item_categories?.name ?? editedLine?.itemCategoryName ?? null,
      isLiquidCategory: selectedItem.item_categories?.is_liquid_category ?? editedLine?.isLiquidCategory ?? false,
      liquidSaleKind: (selectedItem.item_categories?.liquid_sale_kind ?? editedLine?.liquidSaleKind ?? null) as StampLogItem["liquidSaleKind"],
      outboundRuleType: customerMode === "demo" ? "demo" : customerMode === "adjustment" ? "adjustment" : remarkType === "service" ? "service" : remarkType === "price_adjust" ? "price_adjust" : remarkType === "exchange_in" ? "exchange_in" : remarkType === "exchange_out" || remarkType === "as_exchange_out" ? "exchange_out" : "standard",
      stampCountPerItem: selectedItem.item_categories?.is_stamp_eligible ? selectedItem.item_categories.stamp_count_per_item : (editedLine?.stampCountPerItem ?? 0),
      quantity,
      unitPrice: price,
      adjustedUnitPrice: remarkType === "price_adjust" ? adjustedPrice : null,
      amount: lineAmount,
      remark,
      lineText,
      costSourceSaleLogId: exchangeSaleSource.split(":")[0] || undefined,
      costSourceSaleLineIndex: exchangeSaleSource
        ? Number(exchangeSaleSource.split(":")[1])
        : undefined,
      adjustmentCostSourceReceiptLineId:
        remarkType === "correction_in"
          ? adjustmentCostSource || undefined
          : undefined,
      adjustmentUnitCost:
        remarkType === "free_in"
          ? 0
          : remarkType === "correction_in" && adjustmentUnitCost !== ""
            ? parsedAdjustmentUnitCost
            : undefined,
      adjustmentReason:
        remarkType === "loss_out"
          ? adjustmentReason
          : remarkType === "correction_out"
            ? "correction"
            : undefined,
      adjustmentType:
        customerMode === "adjustment"
          ? remarkType === "correction_in" ||
            remarkType === "correction_out" ||
            remarkType === "free_in" ||
            remarkType === "loss_out"
            ? remarkType
            : undefined
          : undefined,
      exchangeAdditionalAmount:
        remarkType === "exchange_out"
          ? Math.max(0, Math.floor(parsedExchangeAdditionalAmount))
          : undefined,
      inventoryAction:
        customerMode === "demo"
          ? "out"
          : remarkType === "exchange_in"
            ? "exchange_in"
            : remarkType === "exchange_out"
              ? "exchange_out"
              : remarkType === "as_exchange_out"
                ? "as_exchange_out"
                : remarkType === "correction_in" || remarkType === "free_in"
                  ? "adjustment_in"
                  : remarkType === "correction_out" || remarkType === "loss_out"
                    ? "adjustment_out"
                    : "out",
    };

    setDraftLines((prev) =>
      editingLineId
        ? prev.map((line) => (line.id === editingLineId ? nextLine : line))
        : [...prev, nextLine],
    );
    resetLineInputs();
    setRecentlySavedLineId(nextLine.id);
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
      lineRefs.current.get(nextLine.id)?.scrollIntoView({ behavior: "smooth", block: "center" });
      window.setTimeout(() => setRecentlySavedLineId(null), 1600);
    }));
  };

  const handleEditLine = (line: DraftStampLogLine) => {
    const item: ItemType = items.find(
      (candidate) => candidate.id === line.itemId,
    ) ?? {
      id: line.itemId,
      category_id: null,
      item_code: "",
      item_name: line.itemName,
      selling_price: line.unitPrice,
      liquid_type: null,
      liquid_flavor: null,
      note: null,
      is_use: true,
      created_at: "",
      updated_at: "",
      item_categories: line.itemCategoryName
        ? {
            id: "",
            name: line.itemCategoryName,
            order_index: 0,
            is_liquid_category: Boolean(line.isLiquidCategory),
            liquid_sale_kind: line.liquidSaleKind ?? null,
            is_stamp_eligible: Boolean(line.stampCountPerItem),
            stamp_count_per_item: line.stampCountPerItem ?? 0,
            created_at: "",
          }
        : null,
    };

    setEditingLineId(line.id);
    setSelectedItem(item);
    setItemSearch("");
    setShowItemResults(false);
    setQuantity(line.quantity);
    window.requestAnimationFrame(() => itemSelectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
    setCustomRemark("");
    setExchangeMemo("");
    setExchangeSaleSource(
      line.costSourceSaleLogId && line.costSourceSaleLineIndex
        ? `${line.costSourceSaleLogId}:${line.costSourceSaleLineIndex}`
        : "",
    );
    setAdjustmentCostSource(line.adjustmentCostSourceReceiptLineId ?? "");
    setAdjustmentUnitCost(
      line.adjustmentUnitCost == null ? "" : String(line.adjustmentUnitCost),
    );
    setExchangeAdditionalAmount(
      line.exchangeAdditionalAmount == null
        ? ""
        : String(line.exchangeAdditionalAmount),
    );
    setAdjustmentReason(line.adjustmentReason ?? "correction");
    setPriceAdjustAmount(
      typeof line.adjustedUnitPrice === "number"
        ? String(line.adjustedUnitPrice)
        : "0",
    );
    setPriceAdjustMemo("");
    setOperationMemo("");

    if (line.inventoryAction === "adjustment_in") {
      setRemarkType(
        line.adjustmentType === "free_in" ? "free_in" : "correction_in",
      );
      setOperationMemo(
        line.remark?.replace(/^재고조정-(?:정정|무상) 입고,?/, "").trim() ?? "",
      );
    } else if (line.inventoryAction === "adjustment_out") {
      setRemarkType(
        line.adjustmentType === "loss_out" ||
          line.adjustmentReason !== "correction"
          ? "loss_out"
          : "correction_out",
      );
      setOperationMemo(
        line.remark?.replace(/^재고조정-(?:정정|손실) 출고,?/, "").trim() ?? "",
      );
    } else if (line.inventoryAction === "exchange_in") {
      setRemarkType("exchange_in");
      const match = line.remark?.match(/^교환입고(?:,(.*)|\((.*)\))$/);
      setExchangeMemo(match?.[1] ?? match?.[2] ?? "");
    } else if (line.inventoryAction === "exchange_out") {
      setRemarkType("exchange_out");
      const match = line.remark?.match(/^교환출고(?:,(.*)|\((.*)\))$/);
      setExchangeMemo(match?.[1] ?? match?.[2] ?? "");
    } else if (line.inventoryAction === "as_exchange_out") {
      setRemarkType("as_exchange_out");
      const match = line.remark?.match(/^A\/S 교환출고(?:,(.*)|\((.*)\))$/);
      setExchangeMemo(match?.[1] ?? match?.[2] ?? "");
    } else if (customerMode === "demo" || line.remark?.startsWith("시연용")) {
      setRemarkType("demo");
      setOperationMemo(line.remark?.replace(/^시연용,?/, "").trim() ?? "");
    } else if (typeof line.adjustedUnitPrice === "number") {
      setRemarkType("price_adjust");
      setPriceAdjustMemo(
        line.remark === "가격 조정" ? "" : (line.remark ?? ""),
      );
    } else if (line.remark?.startsWith("서비스")) {
      setRemarkType("service");
      setCustomRemark(line.remark.match(/^서비스\((.*)\)$/)?.[1] ?? "");
    } else if (line.remark) {
      setRemarkType("custom");
      setCustomRemark(line.remark);
    } else {
      setRemarkType("");
    }
  };

  const getShipmentTypeLabel = (line: DraftStampLogLine) => {
    if (line.adjustmentType === "free_in") return "재고조정-무상 입고";
    if (line.adjustmentType === "correction_in") return "재고조정-정정 입고";
    if (line.adjustmentType === "correction_out") return "재고조정-정정 출고";
    if (line.adjustmentType === "loss_out") return "재고조정-손실 출고";
    if (line.inventoryAction === "adjustment_in") return "재고조정-정정 입고";
    if (line.inventoryAction === "adjustment_out") return "재고조정-정정 출고";
    if (line.inventoryAction === "exchange_in") return "교환입고";
    if (line.inventoryAction === "exchange_out") return "교환출고";
    if (line.inventoryAction === "as_exchange_out") return "A/S 교환출고";
    if (line.remark?.startsWith("시연용")) return "시연용";
    if (typeof line.adjustedUnitPrice === "number") return "가격조정";
    if (line.remark?.startsWith("서비스")) return "서비스";
    return "일반판매";
  };

  const getShipmentTypeClassName = (line: DraftStampLogLine) => {
    const type = getShipmentTypeLabel(line);

    if (type === "서비스") return "bg-sky-50 text-sky-700";
    if (type === "교환입고") return "bg-emerald-50 text-emerald-700";
    if (type === "교환출고") return "bg-amber-50 text-amber-700";
    if (type === "A/S 교환출고") return "bg-rose-50 text-rose-700";
    if (type === "가격조정") return "bg-violet-50 text-violet-700";
    return "bg-gray-100 text-gray-600";
  };

  const getLineDisplayMemo = (line: DraftStampLogLine) => {
    const remark = line.remark?.trim();
    if (!remark) return "";

    const typedMemo = remark.match(
      /^(?:서비스|교환입고|교환출고|A\/S 교환출고|시연용)(?:,(.*)|\((.*)\))$/,
    );
    const displayMemo = typedMemo?.[1] ?? typedMemo?.[2];
    if (displayMemo) return displayMemo.trim();

    if (
      remark === "서비스" ||
      remark === "교환입고" ||
      remark === "교환출고" ||
      remark === "A/S 교환출고" ||
      remark === "시연용" ||
      remark === "가격 조정" ||
      remark === "가격조정"
    ) {
      return "";
    }

    return remark;
  };

  const setLineRef = (id: string) => (node: HTMLElement | null) => {
    if (node) {
      lineRefs.current.set(id, node);
    } else {
      lineRefs.current.delete(id);
    }
  };

  const captureLinePositions = () => {
    const nextRects = new Map<string, DOMRect>();
    lineRefs.current.forEach((node, id) => {
      nextRects.set(id, node.getBoundingClientRect());
    });
    previousLineRectsRef.current = nextRects;
  };

  const moveLine = (fromIndex: number, direction: -1 | 1) => {
    const group = getLineDisplayGroup(draftLines[fromIndex]);
    const groupIndexes = draftLines.reduce<number[]>((indexes, line, index) => {
      if (getLineDisplayGroup(line) === group) indexes.push(index);
      return indexes;
    }, []);
    const groupPosition = groupIndexes.indexOf(fromIndex);
    const toIndex = groupIndexes[groupPosition + direction];
    captureLinePositions();
    setDraftLines((prev) => {
      if (toIndex === undefined) return prev;

      const next = [...prev];
      [next[fromIndex], next[toIndex]] = [next[toIndex], next[fromIndex]];
      return next;
    });
  };
  const canMoveLine = (fromIndex: number, direction: -1 | 1) => {
    const line = draftLines[fromIndex];
    if (!line || getLineDisplayGroup(line) === 1) return false;
    const groupIndexes = draftLines.reduce<number[]>((indexes, candidate, index) => {
      if (getLineDisplayGroup(candidate) === getLineDisplayGroup(line)) {
        indexes.push(index);
      }
      return indexes;
    }, []);
    const groupPosition = groupIndexes.indexOf(fromIndex);
    return groupIndexes[groupPosition + direction] !== undefined;
  };

  useLayoutEffect(() => {
    const previousRects = previousLineRectsRef.current;
    if (previousRects.size === 0) return;

    lineRefs.current.forEach((node, id) => {
      const previousRect = previousRects.get(id);
      if (!previousRect) return;

      const currentRect = node.getBoundingClientRect();
      const deltaY = previousRect.top - currentRect.top;
      if (deltaY === 0) return;

      node.style.transition = "none";
      node.style.transform = `translateY(${deltaY}px)`;
      node.style.zIndex = "1";

      requestAnimationFrame(() => {
        node.style.transition = "transform 180ms ease";
        node.style.transform = "translateY(0)";

        node.addEventListener(
          "transitionend",
          () => {
            node.style.transition = "";
            node.style.transform = "";
            node.style.zIndex = "";
          },
          { once: true },
        );
      });
    });

    previousLineRectsRef.current = new Map();
  }, [draftLines]);

  const storeField = (
    <div>
      <span className="block text-sm font-medium mb-2">
        매장명 <span className="text-rose-600">*</span>
      </span>
      <div className="grid grid-cols-2 gap-2">
        {Object.values(StoreTypeEnum).map((option) => (
          <Button
            key={option.value}
            type="button"
            size="sm"
            variant={storeName === option.value ? "primary" : "gray"}
            onClick={() => {
              setStoreName(option.value);
              setPaymentType("");
            }}
          >
            {option.name}
          </Button>
        ))}
      </div>
    </div>
  );

  const paymentField = (
    <div>
      <span className="block text-sm font-medium mb-2">
        결제 유형 <span className="text-rose-600">*</span>
      </span>
      <div className="grid grid-cols-3 gap-2">
        {paymentTypeOptions.map((option) => (
          <Button
            key={option.value}
            type="button"
            size="sm"
            variant={paymentType === option.value ? "primary" : "gray"}
            onClick={() => setPaymentType(option.value)}
          >
            {option.name}
          </Button>
        ))}
      </div>
    </div>
  );

  const stampCountField = (
    <div className={step === 1 ? "h-full min-w-0 w-full" : undefined}>
      {step !== 1 && (
        <label className="mb-1 block text-sm font-medium text-gray-700">
          스탬프 개수 <span className="text-rose-600">*</span>
        </label>
      )}
      <div
        className={
          step === 1
            ? "grid h-full grid-cols-[42px_28px_28px] items-stretch gap-1"
            : "flex items-center gap-2"
        }
      >
        <input
          type="text"
          value={amount}
          onChange={(e) => {
            if (!isStampAmountEditable) return;
            const v = e.target.value;
            if (v === "" || /^[0-9]+$/.test(v)) {
              setAmount(v === "" ? 0 : Number(v));
            }
          }}
          disabled={!isStampAmountEditable}
          className={`${step === 1 ? "h-full min-h-9 w-full px-1" : "w-16 px-3 py-2"} rounded-lg border border-gray-300 text-center text-sm focus:border-transparent focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:bg-gray-100 disabled:text-gray-500`}
        />
        <button
          type="button"
          onClick={() => setAmount((v) => Math.max(0, v - 1))}
          disabled={!isStampAmountEditable}
          className={`${step === 1 ? "h-full min-h-9 w-7" : "h-9 w-8"} flex items-center justify-center rounded-lg border border-gray-300 bg-white text-lg leading-none text-gray-600 transition-colors hover:bg-gray-50 active:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-40`}
        >
          −
        </button>
        <button
          type="button"
          onClick={() => setAmount((v) => v + 1)}
          disabled={!isStampAmountEditable}
          className={`${step === 1 ? "h-full min-h-9 w-7" : "h-9 w-8"} flex items-center justify-center rounded-lg bg-brand-500 text-lg leading-none text-white transition-colors hover:bg-brand-600 active:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-40`}
        >
          +
        </button>
      </div>
      {!isStampAmountEditable ? (
        <p className="mt-1.5 whitespace-nowrap text-[10px] text-gray-400">
          {customerMode === "x"
            ? "미적립 고객은 스탬프가 적립되지 않습니다."
            : "수정 시 스탬프 개수는 변경되지 않습니다."}
        </p>
      ) : (
        step !== 1 &&
        amount === 0 && (
          <p className="mt-1.5 whitespace-nowrap text-[10px] text-gray-400">
            0개 입력시{" "}
            <span className="font-medium text-gray-500">
              미적립 처리됩니다.
            </span>
          </p>
        )
      )}
    </div>
  );

  const stepOneStoreField = (
    <div className="grid grid-cols-[140px_minmax(0,1fr)] items-center border-b border-gray-200">
      <div className="flex h-full items-center border-r border-gray-200 px-4 py-[10px] text-sm font-bold text-gray-800">
        <span className="mr-2 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-500 text-[11px] font-bold leading-none text-white">
          {hasConfirmedStore ? "✓" : "1"}
        </span>
        출고 매장 <span className="ml-1 text-rose-600">*</span>
      </div>
      <div className="grid grid-cols-2 gap-[10px] px-4 py-[4.5px] [&_button]:h-8 [&_button]:py-0 sm:[&_button]:py-0">
        {Object.values(StoreTypeEnum).map((option) => (
          <Button
            key={option.value}
            type="button"
            size="sm"
            variant={
              hasConfirmedStore && storeName === option.value
                ? "primary"
                : "gray"
            }
            className="rounded-lg"
            onClick={() => {
              if (storeName !== option.value) {
                setPaymentType("");
                setSplitPayments([]);
              }
              setStoreName(option.value);
              setHasConfirmedStore(true);
            }}
          >
            {option.name}
          </Button>
        ))}
      </div>
    </div>
  );

  const stepOnePaymentField = (
    <div className="grid grid-cols-[140px_minmax(0,1fr)] border-b border-gray-200">
      <div className="flex items-center border-r border-gray-200 px-4 py-[10px] text-sm font-bold text-gray-800">
        <span className="mr-2 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-500 text-[11px] font-bold leading-none text-white">
          {hasValidPayment ? "✓" : hideRemoteDeliveryMethods ? "2" : "3"}
        </span>
        결제 정보 <span className="ml-1 text-rose-600">*</span>
      </div>
      <div className="min-w-0 px-4 py-[4.5px] [&_button]:h-8 [&_button]:py-0 sm:[&_button]:py-0">
        <div className="grid grid-cols-3 gap-[10px]">
          {(
            [
              { value: "single", label: "단일결제" },
              { value: "split", label: "분할결제" },
              { value: "remark", label: "특이사항" },
            ] as const
          ).map((option) => (
            <Button
              key={option.value}
              type="button"
              size="sm"
              variant={paymentMode === option.value ? "primary" : "gray"}
              className="rounded-lg"
              onClick={() => {
                setPaymentMode(option.value);
                if (option.value === "remark") {
                  setPaymentType(PaymentTypeEnum.SHIPMENT_REMARK.value);
                  setSplitPayments([]);
                } else if (option.value === "single") {
                  setSplitPayments([]);
                  if (paymentType === PaymentTypeEnum.SHIPMENT_REMARK.value)
                    setPaymentType("");
                } else {
                  setPaymentType("");
                }
              }}
            >
              {option.label}
            </Button>
          ))}
        </div>

        {paymentMode !== "remark" && (
          <div className="mt-[5px] border-t border-gray-200 pt-1">
            <div className="grid grid-cols-3 gap-[10px]">
              {paymentTypeOptions.map((option) => {
                const splitPayment = splitPayments.find(
                  (payment) => payment.paymentType === option.value,
                );
                const selected =
                  paymentMode === "single"
                    ? paymentType === option.value
                    : Boolean(splitPayment);
                return (
                  <Button
                    key={option.value}
                    type="button"
                    size="sm"
                    disabled={!paymentMode}
                    variant={selected ? "primary" : "gray"}
                    onClick={() => {
                      if (paymentMode === "single") {
                        setPaymentType(option.value);
                        return;
                      }
                      setSplitPayments((current) =>
                        current.some(
                          (payment) => payment.paymentType === option.value,
                        )
                          ? current.filter(
                              (payment) => payment.paymentType !== option.value,
                            )
                          : [
                              ...current,
                              {
                                paymentType: option.value,
                                paymentTypeName: option.name,
                                amount: 0,
                              },
                            ],
                      );
                    }}
                  >
                    <span className="whitespace-nowrap">{option.name}</span>
                  </Button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );

  const stepOneDeliveryField = (
    <div className="grid grid-cols-[140px_minmax(0,1fr)] border-b border-gray-200">
      <div className="flex items-center border-r border-gray-200 px-4 py-[10px] text-sm font-bold text-gray-800">
        <span className="mr-2 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-500 text-[11px] font-bold leading-none text-white">
          {hasConfirmedDeliveryMethod && hasValidDeliveryInfo ? "✓" : "2"}
        </span>
        수령 방식 <span className="ml-1 text-rose-600">*</span>
      </div>
      <div className="min-w-0 px-4 py-[4.5px] [&_button]:h-8 [&_button]:py-0 sm:[&_button]:py-0">
        <div
          className={`grid gap-[10px] ${hideRemoteDeliveryMethods ? "grid-cols-1" : "grid-cols-3"}`}
        >
          {(hideRemoteDeliveryMethods
            ? ([{ value: "store_visit", label: "매장방문" }] as const)
            : ([
                { value: "store_visit", label: "매장방문" },
                { value: "parcel", label: "택배" },
                { value: "delivery", label: "배달" },
              ] as const)
          ).map((option) => (
            <div key={option.value} className="relative min-w-0">
              <Button
                type="button"
                size="sm"
                className="w-full"
                variant={
                  hasConfirmedDeliveryMethod && deliveryMethod === option.value
                    ? "primary"
                    : "gray"
                }
                onClick={() => {
                  setDeliveryMethod(option.value);
                  setHasConfirmedDeliveryMethod(true);
                  setPaymentType("");
                  setSplitPayments([]);
                  if (option.value === "store_visit") {
                    setDeliveryType("");
                    setParcelCarrier("");
                    setDeliveryAddress("");
                    setDeliveryFeeInput("");
                  }
                }}
              >
                {option.label}
              </Button>
            </div>
          ))}
        </div>
        {deliveryMethod === "delivery" && (
          <div className="mt-[5px] border-t border-gray-200 pt-1">
            <div className="grid grid-cols-3 gap-[10px]">
              {(
                [
                  { value: "agency", label: "배달대행" },
                  { value: "self", label: "자체배달" },
                  { value: "customer_quick", label: "손님퀵" },
                ] as const
              ).map((option) => (
                <Button
                  key={option.value}
                  type="button"
                  size="sm"
                  variant={deliveryType === option.value ? "primary" : "gray"}
                  onClick={() => {
                    setDeliveryType(option.value);
                    if (option.value !== "agency") {
                      setDeliveryFeeInput("");
                    }
                  }}
                  className="w-full"
                >
                  {option.label}
                </Button>
              ))}
            </div>
          </div>
        )}
        {deliveryMethod !== "store_visit" &&
          (deliveryMethod !== "delivery" || deliveryType !== "") && (
            <div
              className={`mt-[10px] grid items-start gap-2 ${
                deliveryMethod === "parcel"
                  ? "grid-cols-1 sm:grid-cols-[150px_minmax(0,1fr)_88px]"
                  : deliveryType === "agency"
                    ? "grid-cols-1 sm:grid-cols-[150px_minmax(0,1fr)_88px]"
                    : "grid-cols-1 sm:grid-cols-[minmax(0,1fr)_88px]"
              }`}
            >
              {deliveryMethod === "parcel" && (
                <div>
                  <input
                    type="text"
                    maxLength={30}
                    value={parcelCarrier}
                    onChange={(event) => setParcelCarrier(event.target.value)}
                    placeholder="ex) 우체국,GS편의점"
                    className="h-9 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm outline-none transition placeholder:text-gray-400 hover:border-brand-300 focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
                  />
                  <div className="relative mt-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={5}
                      value={deliveryFeeInput}
                      onChange={(event) => {
                        const value = event.target.value;
                        if (
                          value === "" ||
                          (/^[0-9]+$/.test(value) && value.length <= 5)
                        ) {
                          setDeliveryFeeInput(value);
                        }
                      }}
                      placeholder="택배비"
                      aria-label="택배비"
                      className="h-9 w-full rounded-lg border border-gray-300 bg-white pl-3 pr-7 text-right text-sm outline-none transition placeholder:text-left placeholder:text-gray-400 hover:border-brand-300 focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
                    />
                    <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-xs text-gray-500">
                      원
                    </span>
                  </div>
                </div>
              )}
              {deliveryMethod === "delivery" && deliveryType === "agency" && (
                <div>
                  <div className="relative">
                    <textarea
                      inputMode="numeric"
                      maxLength={5}
                      rows={3}
                      value={deliveryFeeInput}
                      onChange={(event) => {
                        const value = event.target.value;
                        if (
                          value === "" ||
                          (/^[0-9]+$/.test(value) && value.length <= 5)
                        ) {
                          setDeliveryFeeInput(value);
                        }
                      }}
                      placeholder={"대행료 입력시\n자동계산 됩니다."}
                      className={`h-20 w-full resize-none overflow-hidden rounded-lg border border-gray-300 bg-white px-2 pr-7 text-[13px] leading-5 outline-none transition placeholder:text-center placeholder:text-gray-400 hover:border-brand-300 focus:border-brand-500 focus:ring-2 focus:ring-brand-100 ${
                        deliveryFeeInput
                          ? "py-[18px] text-right"
                          : "py-[18px] text-center"
                      }`}
                    />
                    <span className="pointer-events-none absolute right-2 top-[28px] -translate-y-1/2 text-xs text-gray-500">
                      원
                    </span>
                    {deliveryFeeInput && (
                      <span className="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-brand-50 px-2.5 py-0.5 text-center text-[11px] font-semibold text-brand-600">
                        최종 {formatAmount(activeDeliveryFee)}원
                      </span>
                    )}
                  </div>
                </div>
              )}
              <div className="min-w-0">
                <textarea
                  value={deliveryAddress}
                  onChange={(event) => setDeliveryAddress(event.target.value)}
                  placeholder={
                    customerAddress?.trim()
                      ? "배송 주소를 확인하세요."
                      : "배송 주소를 입력하세요."
                  }
                  rows={3}
                  className="h-20 w-full resize-none rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm leading-5 outline-none transition placeholder:text-gray-400 hover:border-brand-300 focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
                />
              </div>
              <div>
                <div className="grid h-[82px] grid-rows-2 gap-[10px]">
                  <Button
                    type="button"
                    size="xs"
                    variant={
                      deliveryAddressSource === "registered"
                        ? "primary"
                        : "gray"
                    }
                    disabled={!customerAddress?.trim()}
                    onClick={() => {
                      setDeliveryAddressSource("registered");
                      setDeliveryAddress(customerAddress?.trim() ?? "");
                    }}
                    className="h-9 w-full"
                  >
                    불러오기
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant={
                      deliveryAddressSource === "new" ? "primary" : "gray"
                    }
                    onClick={() => {
                      setDeliveryAddressSource("new");
                      setDeliveryAddress("");
                    }}
                    className="h-9 w-full"
                  >
                    새로작성
                  </Button>
                </div>
              </div>
            </div>
          )}
      </div>
    </div>
  );

  const stepOneStampField = (
    <>
      <div className="grid grid-cols-[140px_minmax(0,1fr)]">
        <div className="flex items-center border-r border-gray-200 px-4 py-2 text-gray-800">
          <span className="mr-2 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-500 text-[11px] font-bold leading-none text-white">
            5
          </span>
          <div className="min-w-0">
            <p className="text-sm font-bold">스탬프 적립</p>
            <p className="mt-0.5 whitespace-nowrap text-[11px] font-semibold text-brand-600">
              0개 입력시 미적립
            </p>
          </div>
        </div>
        <div className="min-w-0 space-y-2 px-4 py-2">
          <div
            className={`grid items-stretch gap-[10px] ${
              isEditMode
                ? "grid-cols-[110px_144px_minmax(0,1fr)]"
                : "grid-cols-[110px_minmax(0,1fr)_80px_80px]"
            }`}
          >
            <div>{stampCountField}</div>
            {isEditMode ? (
              <div className="grid h-[52px] w-full min-w-0 grid-cols-2 items-stretch gap-[10px]">
                <div className="flex flex-col items-center justify-center rounded-lg border border-gray-200 bg-gray-50 px-2 py-1 text-center leading-none">
                  <span className="text-[11px] font-semibold text-gray-500">기존</span>
                  <strong className="mt-1 whitespace-nowrap text-base text-gray-900">
                    {currentStampCount}개
                  </strong>
                </div>
                <div className="flex flex-col items-center justify-center rounded-lg border border-gray-200 bg-gray-50 px-2 py-1 text-center leading-none">
                  <span className="text-[11px] font-semibold text-gray-500">잔여</span>
                  <strong className="mt-1 whitespace-nowrap text-base text-brand-600">
                    {remainingStampCount}개
                  </strong>
                </div>
              </div>
            ) : (
              <div className="grid min-w-0 grid-cols-[minmax(0,23fr)_24px_minmax(0,23fr)_minmax(0,4fr)] items-stretch gap-[10px]">
                <div className="flex items-center justify-center rounded-lg border border-gray-200 bg-gray-50 px-2 py-1 text-center">
                  <strong className="whitespace-nowrap text-base text-gray-900">
                    {currentStampCount}개
                  </strong>
                </div>
                <span className="flex h-6 w-6 self-center items-center justify-center rounded-full bg-gray-100 text-gray-500 ring-1 ring-gray-200">
                  <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="h-3.5 w-3.5">
                    <path d="M4 10h11m-4-4 4 4-4 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </span>
                <div className="flex items-center justify-center rounded-lg border border-gray-200 bg-gray-50 px-2 py-1 text-center">
                  <strong className="whitespace-nowrap text-base text-brand-600">
                    {currentStampCount + amount}개
                  </strong>
                </div>
                <div aria-hidden="true" />
              </div>
            )}
            {isEditMode ? (
              initialCouponUse || canStartCouponUseInEdit ? (
                <div className="relative flex min-w-0 items-center gap-2 justify-self-start">
                  {useCouponAfterShipment && (
                    <div className="flex h-[52px] flex-col items-center justify-center rounded-lg border border-gray-200 bg-gray-50 px-3 py-1 text-center text-xs font-semibold leading-4 text-gray-700">
                      <p className="whitespace-nowrap">
                        {currentCouponUseDisplay.replace(
                          / · (이벤트|기본) 쿠폰 \d+장 사용$/,
                          " $1",
                        )}
                      </p>
                      <p className="whitespace-nowrap text-gray-500">
                        쿠폰 {couponUseQuantity}장 사용
                      </p>
                      {liquidSaleError && (
                        <p className="mt-1 whitespace-pre-line text-rose-600">
                          {`${liquidSaleError}\n쿠폰 적용 액상을 확인해 주세요.`}
                        </p>
                      )}
                    </div>
                  )}
                  {useCouponAfterShipment ? (
                    <div className="grid h-[52px] shrink-0 grid-cols-2 gap-1">
                      <Button
                        type="button"
                        size="xs"
                        variant="gray"
                        className="h-full w-10 whitespace-normal px-1 text-[11px] leading-3"
                        onClick={() => {
                          setUseCouponAfterShipment(false);
                          setIsCouponEditOpen(false);
                        }}
                      >
                        쿠폰<br />취소
                      </Button>
                      <Button
                        type="button"
                        size="xs"
                        variant="gray"
                        className="h-full w-10 whitespace-normal px-1 text-[11px] leading-3"
                        onClick={() => {
                          setCouponEditDraft({
                            quantity: couponUseQuantity,
                            breathType:
                              couponBreathType ||
                              initialCouponUse?.breathType ||
                              BreathTypeEnum.MTL.value,
                            saleKind: couponSaleKind,
                          });
                          setIsCouponEditOpen(true);
                        }}
                      >
                        쿠폰<br />수정
                      </Button>
                    </div>
                  ) : (
                    initialCouponUse ? (
                      <Button
                        type="button"
                        size="xs"
                        variant="gray"
                        className="h-8 shrink-0 whitespace-nowrap"
                        onClick={() => setUseCouponAfterShipment(true)}
                      >
                        되돌리기
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        size="xs"
                        className="h-8 shrink-0 whitespace-nowrap"
                        onClick={() => {
                          const breathType = BreathTypeEnum.MTL.value;
                          setCouponUseQuantity(1);
                          setCouponBreathType(breathType);
                          setCouponSaleKind("event");
                          setCouponEditDraft({
                            quantity: 1,
                            breathType,
                            saleKind: "event",
                          });
                          setUseCouponAfterShipment(true);
                          setIsCouponEditOpen(true);
                        }}
                      >
                        쿠폰 사용
                      </Button>
                    )
                  )}
                  {useCouponAfterShipment && isCouponEditOpen && couponEditDraft && (
                    <div className="absolute bottom-full right-0 z-[2101] mb-2 w-72 rounded-lg border border-gray-200 bg-white p-3 shadow-lg">
                      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2 text-xs font-semibold text-gray-700">
                        <span>사용 장수</span>
                        <div className="flex items-center justify-end gap-1">
                          <Button type="button" size="xs" variant="gray" className="h-7 w-7 px-0" onClick={() => setCouponEditDraft((draft) => draft ? { ...draft, quantity: Math.max(1, draft.quantity - 1) } : draft)} disabled={couponEditDraft.quantity <= 1}>−</Button>
                          <span className="w-8 text-center text-sm">{couponEditDraft.quantity}장</span>
                          <Button type="button" size="xs" className="h-7 w-7 px-0" onClick={() => setCouponEditDraft((draft) => draft ? { ...draft, quantity: Math.min(maxCouponUseQuantity, draft.quantity + 1) } : draft)} disabled={couponEditDraft.quantity >= maxCouponUseQuantity}>+</Button>
                        </div>
                        <span>호흡 방식</span>
                        <div className="grid grid-cols-2 gap-1">
                          <Button type="button" size="xs" variant={couponEditDraft.breathType === BreathTypeEnum.MTL.value ? "primary" : "gray"} className="h-7 px-2" onClick={() => setCouponEditDraft((draft) => draft ? { ...draft, breathType: BreathTypeEnum.MTL.value } : draft)}>입호흡</Button>
                          <Button type="button" size="xs" variant={couponEditDraft.breathType === BreathTypeEnum.DTL.value ? "primary" : "gray"} className="h-7 px-2" onClick={() => setCouponEditDraft((draft) => draft ? { ...draft, breathType: BreathTypeEnum.DTL.value } : draft)}>폐호흡</Button>
                        </div>
                        <span>분류</span>
                        <div className="grid grid-cols-2 gap-1">
                          <Button type="button" size="xs" variant={couponEditDraft.saleKind === "event" ? "primary" : "gray"} className="h-7 px-2" onClick={() => setCouponEditDraft((draft) => draft ? { ...draft, saleKind: "event" } : draft)}>이벤트</Button>
                          <Button type="button" size="xs" variant={couponEditDraft.saleKind === "basic" ? "primary" : "gray"} className="h-7 px-2" onClick={() => setCouponEditDraft((draft) => draft ? { ...draft, saleKind: "basic" } : draft)}>기본</Button>
                        </div>
                        <div className="col-span-2 mt-1 grid grid-cols-2 gap-2 border-t border-gray-200 pt-2">
                          <Button type="button" size="xs" variant="gray" className="h-8" onClick={() => { setCouponEditDraft(null); setIsCouponEditOpen(false); }}>취소</Button>
                          <Button type="button" size="xs" className="h-8" onClick={() => { setCouponUseQuantity(couponEditDraft.quantity); setCouponBreathType(couponEditDraft.breathType); setCouponSaleKind(couponEditDraft.saleKind); setCouponEditDraft(null); setIsCouponEditOpen(false); }}>저장</Button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="col-span-2" aria-hidden="true" />
              )
            ) : (
              <>
                {customerMode === "normal" && currentStampCount + amount >= 10 ? (
                  <Button
                    type="button"
                    size="xs"
                    variant={!useCouponAfterShipment ? "primary" : "gray"}
                    className="h-full min-h-9 w-20 whitespace-nowrap"
                    onClick={() => setUseCouponAfterShipment(false)}
                  >
                    쿠폰 미사용
                  </Button>
                ) : (
                  <div aria-hidden="true" />
                )}
                {customerMode === "normal" && currentStampCount + amount >= 10 ? (
                  <Button
                    type="button"
                    size="xs"
                    variant={useCouponAfterShipment ? "primary" : "gray"}
                    className="h-full min-h-9 w-full whitespace-nowrap"
                    onClick={() => {
                      setUseCouponAfterShipment(true);
                      if (couponUseQuantity < 1) setCouponUseQuantity(1);
                    }}
                  >
                    쿠폰 사용
                  </Button>
                ) : (
                  <div aria-hidden="true" />
                )}
              </>
            )}
          </div>
        </div>
      </div>
      {!isEditMode &&
        customerMode === "normal" && currentStampCount + amount >= 10 &&
        useCouponAfterShipment && (
          <div className="grid grid-cols-[140px_minmax(0,1fr)] border-t border-gray-200">
            <div className="flex items-center border-r border-gray-200 px-4 py-2 text-gray-800">
              <span className="mr-2 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-500 text-[11px] font-bold leading-none text-white">
                6
              </span>
              <p className="text-sm font-bold">쿠폰 사용</p>
            </div>
            <div className="min-w-0 px-4 py-2">
              <div className="flex flex-nowrap items-center gap-[10px]">
                <div className="grid w-[110px] shrink-0 grid-cols-[42px_28px_28px] items-stretch gap-1">
                  <input
                    type="text"
                    inputMode="numeric"
                    value={couponUseQuantity}
                    onChange={(event) => {
                      const value = event.target.value;
                      if (value === "" || /^[0-9]+$/.test(value)) {
                        setCouponUseQuantity(
                          value === ""
                            ? 0
                            : Math.min(
                                Math.max(1, Number(value)),
                                maxCouponUseQuantity,
                              ),
                        );
                      }
                    }}
                    className="h-full min-h-9 w-full rounded-lg border border-gray-300 bg-white px-1 text-center text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
                  />
                  <button
                    type="button"
                    aria-label="쿠폰 사용 수량 감소"
                    onClick={() =>
                      setCouponUseQuantity((quantity) =>
                        Math.max(1, quantity - 1),
                      )
                    }
                    className="flex h-full min-h-9 w-7 items-center justify-center rounded-lg border border-gray-300 bg-white text-lg leading-none text-gray-600 transition-colors hover:bg-gray-50 active:bg-gray-100"
                  >
                    −
                  </button>
                  <button
                    type="button"
                    aria-label="쿠폰 사용 수량 증가"
                    onClick={() =>
                      setCouponUseQuantity((quantity) =>
                        Math.min(maxCouponUseQuantity, quantity + 1),
                      )
                    }
                    disabled={couponUseQuantity >= maxCouponUseQuantity}
                    className="flex h-full min-h-9 w-7 items-center justify-center rounded-lg bg-brand-500 text-lg leading-none text-white transition-colors hover:bg-brand-600 active:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    +
                  </button>
                </div>
                {[BreathTypeEnum.MTL, BreathTypeEnum.DTL].map((option) => (
                  <Button
                    key={option.value}
                    type="button"
                    size="xs"
                    variant={
                      couponBreathType === option.value ? "primary" : "gray"
                    }
                    className="h-8 whitespace-nowrap"
                    onClick={() => setCouponBreathType(option.value)}
                  >
                    {option.name}
                  </Button>
                ))}
                {(couponBreathType === BreathTypeEnum.MTL.value || couponBreathType === BreathTypeEnum.DTL.value) && <div className="flex items-center gap-1 border-l border-gray-200 pl-2"><Button type="button" size="xs" variant={couponSaleKind === "event" ? "primary" : "gray"} className="h-8 whitespace-nowrap" onClick={() => setCouponSaleKind("event")}>이벤트</Button><Button type="button" size="xs" variant={couponSaleKind === "basic" ? "primary" : "gray"} className="h-8 whitespace-nowrap" onClick={() => setCouponSaleKind("basic")}>기본</Button></div>}
              </div>
              {liquidSaleError && <p className="mt-2 whitespace-pre-line text-xs font-medium text-rose-600">{`${liquidSaleError}\n쿠폰 적용 액상을 변경해 주세요.`}</p>}
            </div>
          </div>
        )}
    </>
  );

  const stepOneReservationField = stepOneReservationSlot ? (
    <div className="grid grid-cols-[140px_minmax(0,1fr)] border-b border-gray-200">
      <div className="flex items-center border-r border-gray-200 px-4 py-[10px] text-sm font-bold text-gray-800">
        <span className="mr-2 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-500 text-[11px] font-bold leading-none text-white">
          4
        </span>
        출고일 <span className="ml-1 text-rose-600">*</span>
      </div>
      <div className="min-w-0 px-4 py-[4.5px] [&_button]:h-8 [&_button]:py-0 sm:[&_button]:py-0 [&_input]:h-8">
        {stepOneReservationSlot}
      </div>
    </div>
  ) : null;

  const itemSelectionField = (
    <div ref={itemSelectionRef} className="sticky top-0 z-20 grid grid-cols-1 gap-3 rounded-lg border border-gray-200 bg-gray-50 p-3 pb-4 shadow-sm lg:grid-cols-2 lg:items-stretch">
      <div className="min-w-0">
        {editingLineId && (
          <span className="mb-1 block w-fit rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-600">
            선택 품목 수정 중
          </span>
        )}
        <div className="grid gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(270px,1fr)]">
          <div className="min-w-0">
            <div ref={itemSearchRef} className="relative">
              <div className="relative">
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="m21 21-4.35-4.35m2.1-5.4a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Z"
                  />
                </svg>
                <input
                  type="text"
                  value={selectedItem ? getItemLabel(selectedItem) : itemSearch}
                  onChange={(e) => {
                    if (!selectedItem) {
                      setItemSearch(e.target.value);
                    }
                  }}
                  onFocus={() => {
                    if (!selectedItem && itemSearch.trim()) {
                      setShowItemResults(true);
                    }
                  }}
                  disabled={!!selectedItem}
                  className={`h-10 w-full rounded-lg border border-gray-300 bg-white pl-9 pr-10 text-sm font-medium text-gray-900 shadow-sm outline-none transition placeholder:font-normal placeholder:text-gray-500 hover:border-brand-300 focus:border-brand-500 focus:ring-2 focus:ring-brand-100 ${
                    selectedItem
                      ? "bg-gray-100 text-gray-700 cursor-not-allowed"
                      : "bg-white"
                  }`}
                  placeholder="품목명을 입력하세요"
                />
                {selectedItem && !editingLineId ? (
                  <button
                    type="button"
                    onClick={handleItemRemove}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-700"
                    aria-label="품목 선택 해제"
                  >
                    X
                  </button>
                ) : !selectedItem ? (
                  isItemSearchPending && (
                    <div className="absolute right-3 top-1/2 -translate-y-1/2">
                      <div className="w-4 h-4 border-2 border-brand-300 border-t-brand-600 rounded-full animate-spin" />
                    </div>
                  )
                ) : null}
              </div>

              {!selectedItem &&
                showItemResults &&
                canShowItemSearchResults &&
                items.length > 0 && (
                  <div className="absolute z-50 mt-1 max-h-[272px] w-full overflow-auto rounded-lg border border-brand-200 bg-white shadow-lg">
                    {items.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className="block min-h-[68px] w-full cursor-pointer border-b border-brand-50 px-4 py-3 text-left transition-colors last:border-b-0 hover:bg-brand-50"
                        onClick={() => handleItemSelect(item)}
                      >
                        <div className="min-w-0">
                          <div className="mb-1 flex items-center justify-between gap-3">
                            <span className="block w-fit rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-600">
                              {item.item_categories?.name ?? "미분류"}
                            </span>
                            {item.current_quantity !== undefined && (
                              <span className="shrink-0 text-xs font-semibold text-gray-500">
                                {item.current_quantity.toLocaleString()}개
                              </span>
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="break-words text-sm font-medium text-gray-900">
                              {getItemLabel(item)}
                            </p>
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}

              {!selectedItem && showItemResults && itemSearchQuery.isError && (
                <div
                  role="alert"
                  className="absolute z-50 mt-1 w-full rounded-lg border border-gray-200 bg-white p-4 shadow-lg"
                >
                  <p className="text-sm text-rose-700">
                    품목 또는 재고 잔량을 불러오지 못했습니다.
                  </p>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="mt-2"
                    disabled={isItemsFetching}
                    onClick={() => void itemSearchQuery.refetch()}
                  >
                    다시 조회
                  </Button>
                </div>
              )}

              {!selectedItem &&
                showItemResults &&
                items.length === 0 &&
                itemSearch.trim() &&
                canShowItemSearchResults &&
                !isItemsLoading && (
                  <div className="absolute z-50 w-full mt-1 bg-white border border-brand-200 rounded-lg shadow-lg p-4">
                    <p className="text-sm text-gray-500 text-center">
                      검색 결과가 없습니다.
                    </p>
                  </div>
                )}
            </div>
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
              <input
                type="text"
                value={quantity}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === "" || /^[0-9]+$/.test(v)) {
                    setQuantity(v === "" ? 1 : Math.max(1, Number(v)));
                  }
                }}
                className="h-10 w-16 rounded-lg border border-gray-300 px-3 text-center text-sm focus:border-transparent focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
              <button
                type="button"
                onClick={() => setQuantity((v) => Math.max(1, v - 1))}
                className="flex h-10 w-10 items-center justify-center rounded-lg border border-gray-300 bg-white text-lg leading-none text-gray-600 transition-colors hover:bg-gray-50 active:bg-gray-100"
              >
                −
              </button>
              <button
                type="button"
                onClick={() => setQuantity((v) => v + 1)}
                className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-500 text-lg leading-none text-white transition-colors hover:bg-brand-600 active:bg-brand-700"
              >
                +
              </button>
              {editingLineId && (
                <Button
                  type="button"
                  size="sm"
                  variant="gray"
                  onClick={resetLineInputs}
                  className="h-10"
                >
                  취소
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                onClick={handleAddLine}
                className="h-10"
                disabled={
                  !selectedItem ||
                  quantity < 1 ||
                  (isSelectedMemoRequired && !selectedRuleMemo.trim()) ||
                  (customerMode === "adjustment" &&
                    ![
                      "correction_in",
                      "correction_out",
                      "free_in",
                      "loss_out",
                    ].includes(remarkType))
                }
              >
                {editingLineId ? "수정" : "추가"}
              </Button>
            </div>
          </div>
        </div>
      </div>

      <div
        className={`h-full space-y-3 border-gray-200 lg:col-start-2 lg:flex lg:flex-col lg:border-l lg:pl-3 ${
          remarkType === "" ? "lg:justify-center" : "lg:justify-start"
        }`}
      >
        {customerMode === "adjustment" ? (
          <section className="rounded-xl border border-gray-200 bg-gray-50/70 p-3">
            <div className="grid grid-cols-4 gap-2">
              {visibleRemarkOptions.map((option) => {
                const isLoss = option.value === "loss_out";
                const selected = remarkType === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => handleRemarkTypeChange(option.value)}
                    className={`h-8 cursor-pointer rounded-lg border px-2 text-center transition ${selected ? (isLoss ? "border-rose-500 bg-rose-500 text-white" : "border-brand-500 bg-brand-500 text-white") : "border-gray-300 bg-white text-gray-700 hover:border-brand-300"}`}
                  >
                    <span className="block text-xs font-semibold">
                      {option.name.replace("재고조정-", "")}
                    </span>
                  </button>
                );
              })}
            </div>
            <input
              type="text"
              value={operationMemo}
              onChange={(event) => setOperationMemo(event.target.value)}
              className="mt-2 h-10 min-w-0 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm outline-none transition placeholder:text-gray-500 hover:border-brand-300 focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
              placeholder="재고조정 메모 (선택)"
            />
          </section>
        ) : (
          <div
            className={
              customerMode === "demo"
                ? "grid grid-cols-[minmax(0,1fr)_minmax(0,5fr)] gap-1.5"
                : "grid grid-cols-6 gap-1.5"
            }
          >
            {visibleRemarkOptions.map((option) => (
              <Button
                key={option.value}
                type="button"
                size="xs"
                variant={remarkType === option.value ? "primary" : "gray"}
                className={isNonSalesSpecialCustomer ? "h-10 w-full" : ""}
                onClick={() => handleRemarkTypeChange(option.value)}
              >
                {option.name}
              </Button>
            ))}
            {isNonSalesSpecialCustomer && (
              <input
                type="text"
                value={operationMemo}
                onChange={(event) => setOperationMemo(event.target.value)}
                className="h-10 min-w-0 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm outline-none transition placeholder:text-gray-500 hover:border-brand-300 focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
                placeholder="시연용 품목 메모 (선택)"
              />
            )}
          </div>
        )}
        {customerMode === "adjustment" && remarkType === "loss_out" && (
          <div className="rounded-xl border border-gray-200 bg-gray-50/70 p-3">
            <p className="mb-2 text-xs font-semibold text-gray-700">
              손실 사유
            </p>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  ["damage", "파손"],
                  ["loss", "분실"],
                  ["disposal", "폐기"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setAdjustmentReason(value)}
                  className={`min-h-10 cursor-pointer rounded-lg border px-2 text-xs font-semibold ${adjustmentReason === value ? "border-rose-500 bg-rose-500 text-white" : "border-gray-300 bg-white text-gray-600 hover:border-rose-300"}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}

        {customerMode === "adjustment" &&
          remarkType === "correction_in" &&
          selectedItem && (
            <div className="space-y-2 rounded-xl border border-gray-200 bg-gray-50/70 p-3">
              <p className="text-xs font-semibold text-gray-700">
                입고 원가 지정
              </p>
              <label className="block text-xs font-medium text-gray-600">
                개당 원가 직접 입력
                <div className="mt-1 flex items-center gap-2">
                  <input
                    type="number"
                    min="0"
                    value={adjustmentUnitCost}
                    onChange={(event) => {
                      setAdjustmentUnitCost(event.target.value);
                      if (event.target.value !== "")
                        setAdjustmentCostSource("");
                    }}
                    placeholder="개당 원가"
                    className="h-10 w-40 rounded-lg border border-gray-300 bg-white px-3 text-right text-sm font-medium shadow-sm outline-none hover:border-brand-300 focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
                  />
                  <span>원</span>
                </div>
              </label>
              <div className="flex items-center gap-2 py-1 text-xs text-gray-400 before:h-px before:flex-1 before:bg-gray-200 after:h-px after:flex-1 after:bg-gray-200">
                또는 기존 매입기록 선택
              </div>
              {adjustmentCostOptionsQuery.isPending ? (
                <p className="text-xs text-gray-500">
                  매입기록을 확인하는 중...
                </p>
              ) : (adjustmentCostOptionsQuery.data ?? []).length ? (
                <div className="grid gap-2 sm:grid-cols-2">
                  {(adjustmentCostOptionsQuery.data ?? []).map((option) => (
                    <button
                      key={option.source_receipt_line_id}
                      type="button"
                      onClick={() => {
                        setAdjustmentCostSource(option.source_receipt_line_id);
                        setAdjustmentUnitCost("");
                      }}
                      className={`cursor-pointer rounded-lg border px-3 py-2 text-left text-xs transition ${adjustmentCostSource === option.source_receipt_line_id ? "border-brand-500 bg-brand-50 text-brand-700" : "border-gray-200 bg-white text-gray-600 hover:border-brand-300"}`}
                    >
                      <span className="block font-semibold">
                        {new Date(option.arrived_on).toLocaleDateString(
                          "ko-KR",
                          {
                            timeZone: "Asia/Seoul",
                          },
                        )}{" "}
                        입고 · {option.supplier_name}
                      </span>
                      <span className="mt-1 block">
                        입고 수량 {option.received_quantity}개
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
                  일치하는 매입기록이 없습니다. 원가 미확정으로 등록되어
                  master의 원가 누락 관리에 표시됩니다.
                </p>
              )}
            </div>
          )}

        {selectedMemoMessages.length > 0 && (
          <div className="space-y-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-700">
            {selectedMemoMessages.map((message) => (
              <p key={message}>
                {message}
                {isSelectedMemoRequired && (
                  <span className="ml-1 font-bold text-rose-600">필수</span>
                )}
              </p>
            ))}
          </div>
        )}

        {(remarkType === "custom" || remarkType === "service") && (
          <div>
            <input
              type="text"
              value={customRemark}
              onChange={(e) => setCustomRemark(e.target.value)}
              className="h-8 w-full rounded-lg border border-gray-300 px-3 text-sm focus:border-transparent focus:outline-none focus:ring-2 focus:ring-brand-500"
              placeholder={
                selectedMemoPlaceholder
                  ? selectedMemoPlaceholder
                  : remarkType === "service"
                    ? "특이사항을 입력하세요. (선택)"
                    : "특이사항을 입력하세요."
              }
            />
          </div>
        )}

        {(remarkType === "exchange_in" ||
          remarkType === "exchange_out" ||
          remarkType === "as_exchange_out") && (
          <input
            type="text"
            value={exchangeMemo}
            onChange={(event) => setExchangeMemo(event.target.value)}
            className="h-8 w-full rounded-lg border border-gray-300 px-3 text-sm focus:border-transparent focus:outline-none focus:ring-2 focus:ring-brand-500"
            placeholder={
              selectedMemoPlaceholder ?? "특이사항을 입력하세요. (선택)"
            }
          />
        )}

        {remarkType === "exchange_in" && selectedItem && (
          <div className="space-y-2 rounded-xl border border-gray-200 bg-gray-50/70 p-3">
            <p className="text-xs font-semibold text-gray-700">
              기존 판매기록 선택
            </p>
            {exchangeSaleOptionsQuery.isPending ? (
              <p className="text-xs text-gray-500">판매기록을 확인하는 중...</p>
            ) : (exchangeSaleOptionsQuery.data ?? []).length ? (
              <div className="grid gap-2 sm:grid-cols-2">
                {(exchangeSaleOptionsQuery.data ?? []).map((option) => {
                  const value = `${option.sale_log_id}:${option.sale_line_index}`;
                  return (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setExchangeSaleSource(value)}
                      className={`cursor-pointer rounded-lg border px-3 py-2 text-left text-xs transition ${exchangeSaleSource === value ? "border-brand-500 bg-brand-50 text-brand-700" : "border-gray-200 bg-white text-gray-600 hover:border-brand-300"}`}
                    >
                      <span className="block font-semibold">
                        {new Date(option.sold_at).toLocaleDateString("ko-KR", {
                          timeZone: "Asia/Seoul",
                        })}{" "}
                        판매
                      </span>
                      <span className="mt-1 block">
                        판매 {option.sold_quantity}개 · 선택 가능{" "}
                        {option.available_quantity}개
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
                판매이력 조회 X (특이사항 메모에 입력하세요)
              </p>
            )}
          </div>
        )}

        {remarkType === "exchange_out" && (
          <label className="block rounded-xl border border-gray-200 bg-gray-50/70 p-3 text-xs font-semibold text-gray-700">
            실제 교환 추가결제액
            <div className="mt-1 flex items-center gap-2">
              <input
                type="number"
                min="0"
                value={exchangeAdditionalAmount}
                onChange={(event) =>
                  setExchangeAdditionalAmount(event.target.value)
                }
                placeholder="없으면 0"
                className="h-10 w-40 rounded-lg border border-gray-300 bg-white px-3 text-right text-sm shadow-sm outline-none hover:border-brand-300 focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
              />
              <span className="text-sm text-gray-500">원</span>
            </div>
            <span className="mt-1 block font-normal text-gray-500">
              일반 구매 품목 금액과 합산되어 현재 선택한 결제방식 매출에 한 번만
              반영됩니다.
            </span>
          </label>
        )}

        {remarkType === "price_adjust" && (
          <div className="grid items-center gap-3 sm:grid-cols-[170px_minmax(0,1fr)]">
            <div className="flex items-center gap-2">
              <span className="shrink-0 text-sm font-medium text-gray-700">
                가격 <span className="text-rose-600">*</span>
              </span>
              <input
                type="text"
                value={priceAdjustAmount}
                onChange={(e) => {
                  const v = e.target.value;
                  if (/^-?[0-9]*$/.test(v)) {
                    setPriceAdjustAmount(v);
                  }
                }}
                inputMode="numeric"
                className="h-8 min-w-0 flex-1 rounded-lg border border-gray-300 px-3 text-right text-sm focus:border-transparent focus:outline-none focus:ring-2 focus:ring-brand-500"
                placeholder="금액"
              />
              <span className="text-sm text-gray-600">원</span>
            </div>
            <input
              type="text"
              value={priceAdjustMemo}
              onChange={(e) => setPriceAdjustMemo(e.target.value)}
              className="h-8 w-full rounded-lg border border-gray-300 px-3 text-sm focus:border-transparent focus:outline-none focus:ring-2 focus:ring-brand-500"
              placeholder={selectedMemoPlaceholder ?? "미입력 시 가격 조정"}
            />
          </div>
        )}
      </div>
    </div>
  );

  const itemListLabel = (
    <div className="mb-2 flex items-center gap-3">
      <span className="text-sm font-medium text-gray-700">
        품목 목록 <span className="text-rose-600">*</span>
      </span>
      {draftLines.length > 0 && (
        <span className="text-xs text-gray-500">
          {new Set(draftLines.map((line) => line.itemId)).size}종 · 총{" "}
          {draftLines.reduce((sum, line) => sum + line.quantity, 0)}개
        </span>
      )}
    </div>
  );

  const couponUseForItemList =
    useCouponAfterShipment && couponBreathType
      ? {
          quantity: couponUseQuantity,
          breathType: couponBreathType,
          saleKind: couponSaleKind,
        }
      : null;
  const deliveryForItemList =
    deliveryMethod === "store_visit"
      ? null
      : {
          name:
            deliveryMethod === "parcel"
              ? `${parcelCarrier.trim() ? `${parcelCarrier.trim()} ` : ""}택배 비용`
              : deliveryType === "self"
                ? "자체배달"
                : deliveryType === "customer_quick"
                  ? "손님퀵"
                  : "배달대행 비용",
          amount: activeDeliveryFee,
        };
  // 스탬프 상태는 출고 작성 중 품목 목록에서만 보여 주고, 저장 품목에는 넣지 않는다.
  const stampAccrualForItemList =
    customerMode === "normal"
      ? {
          amount,
          name: amount > 0 ? `스탬프 ${amount}개 적립` : "스탬프 미적립",
        }
      : null;
  const discountForItemList =
    discountLabel && activeDiscountAmount > 0
      ? { name: discountLabel, amount: activeDiscountAmount }
      : null;
  const liquidSaleRowsForItemList = liquidSaleForSave && liquidAutoAmount > 0
    ? (["mtl", "dtl"] as const).flatMap((breathType) => {
        const resolveBreath = (label: string, value?: "mtl" | "dtl") => value ?? (label.startsWith("입호흡") ? "mtl" : "dtl");
        return [
          ...liquidSaleForSave.appliedRules.filter((rule) => resolveBreath(rule.label, rule.breathType) === breathType).map((rule) => ({ breathType, name: rule.label, unitPrice: rule.salePrice, quantity: rule.count, amount: rule.salePrice * rule.count })),
          ...liquidSaleForSave.additionalBottles.filter((bottle) => resolveBreath(bottle.label, bottle.breathType) === breathType).map((bottle) => ({ breathType, name: bottle.label, unitPrice: bottle.unitPrice, quantity: bottle.quantity, amount: bottle.unitPrice * bottle.quantity })),
        ];
      })
    : [];
  const displayDraftLines = draftLines
    .map((line, sourceIndex) => ({ line, sourceIndex }))
    .sort((left, right) => {
      const groupDifference =
        getLineDisplayGroup(left.line) - getLineDisplayGroup(right.line);
      if (groupDifference !== 0) return groupDifference;
      if (getLineDisplayGroup(left.line) === 1) {
        return (
          (liquidSortOrder[left.line.liquidSaleKind ?? ""] ?? 4) -
            (liquidSortOrder[right.line.liquidSaleKind ?? ""] ?? 4) ||
          left.sourceIndex - right.sourceIndex
        );
      }
      return left.sourceIndex - right.sourceIndex;
    });
  const getLiquidBreath = (line: DraftStampLogLine | undefined) => !line || !isStandardSaleLine(line) ? null : line.liquidSaleKind?.startsWith("mtl_") ? "mtl" : line.liquidSaleKind?.startsWith("dtl_") ? "dtl" : null;
  const hasAutomaticSaleRowAfter = (index: number) => {
    const breath = getLiquidBreath(displayDraftLines[index]?.line);
    return Boolean(breath && liquidSaleRowsForItemList.some((row) => row.breathType === breath) && getLiquidBreath(displayDraftLines[index + 1]?.line) !== breath);
  };
  const automaticSaleRowsBefore = (index: number) => displayDraftLines.slice(0, index).reduce((count, _, lineIndex) => count + (hasAutomaticSaleRowAfter(lineIndex) ? liquidSaleRowsForItemList.filter((row) => row.breathType === getLiquidBreath(displayDraftLines[lineIndex]?.line)).length : 0), 0);
  const virtualItemCount =
    Number(Boolean(couponUseForItemList)) +
    Number(Boolean(deliveryForItemList)) +
    Number(Boolean(stampAccrualForItemList));
  const isFinalReview = step === 3;
  const finalReviewRowIds = [
    ...(couponUseForItemList ? ["coupon"] : []),
    ...(deliveryForItemList ? ["delivery"] : []),
    ...(stampAccrualForItemList ? ["stamp"] : []),
    ...(discountForItemList ? ["discount"] : []),
    ...displayDraftLines.flatMap(({ line }, index) => [
      `line:${line.id}`,
      ...(hasAutomaticSaleRowAfter(index)
        ? liquidSaleRowsForItemList
            .filter((row) => row.breathType === getLiquidBreath(line))
            .map((row, rowIndex) =>
              `liquid:${row.breathType}:${row.name}:${rowIndex}`,
            )
        : []),
    ]),
  ];
  const finalReviewRowKey = finalReviewRowIds.join("|");
  const finalReviewItemDataKey = JSON.stringify({
    lines: draftLines.map((line) => ({
      id: line.id,
      quantity: line.quantity,
      amount: line.amount,
      adjustedUnitPrice: line.adjustedUnitPrice,
      remark: line.remark,
      inventoryAction: line.inventoryAction,
    })),
    coupon: couponUseForItemList,
    delivery: deliveryForItemList,
    stamp: stampAccrualForItemList,
    liquidSale: liquidSaleRowsForItemList,
  });
  const previousFinalReviewItemDataKey = useRef(finalReviewItemDataKey);
  const [checkedFinalReviewRows, setCheckedFinalReviewRows] = useState<
    string[]
  >([]);
  useEffect(() => {
    const currentFinalReviewRowIds = finalReviewRowKey
      ? finalReviewRowKey.split("|")
      : [];
    if (!isFinalReview || !showFinalItemList) {
      setCheckedFinalReviewRows([]);
      onFinalReviewAcknowledgedChange?.(false);
      previousFinalReviewItemDataKey.current = finalReviewItemDataKey;
      return;
    }
    if (previousFinalReviewItemDataKey.current !== finalReviewItemDataKey) {
      previousFinalReviewItemDataKey.current = finalReviewItemDataKey;
      setCheckedFinalReviewRows([]);
      onFinalReviewAcknowledgedChange?.(false);
      return;
    }
    setCheckedFinalReviewRows((current) =>
      autoCheckFinalReviewItems
        ? currentFinalReviewRowIds
        : current.filter((rowId) => currentFinalReviewRowIds.includes(rowId)),
    );
  }, [
    autoCheckFinalReviewItems,
    finalReviewItemDataKey,
    finalReviewRowKey,
    isFinalReview,
    onFinalReviewAcknowledgedChange,
    showFinalItemList,
  ]);
  const hasCheckedEveryFinalReviewRow =
    finalReviewRowIds.length > 0 &&
    finalReviewRowIds.every((rowId) => checkedFinalReviewRows.includes(rowId));
  useEffect(() => {
    onFinalReviewAcknowledgedChange?.(
      isFinalReview && showFinalItemList && hasCheckedEveryFinalReviewRow,
    );
  }, [
    hasCheckedEveryFinalReviewRow,
    isFinalReview,
    onFinalReviewAcknowledgedChange,
    showFinalItemList,
  ]);
  const finalReviewCell = (rowId: string) => (
    <td className="px-3 py-2 text-center">
      <input
        type="checkbox"
        checked={checkedFinalReviewRows.includes(rowId)}
        onChange={(event) =>
          setCheckedFinalReviewRows((current) =>
            event.target.checked
              ? [...new Set([...current, rowId])]
              : current.filter((id) => id !== rowId),
          )
        }
        className="h-6 w-6 cursor-pointer rounded border-pink-500 accent-pink-500 focus:ring-pink-200"
        aria-label={`${rowId} 확인`}
      />
    </td>
  );

  const itemListContent = (
    <div className="min-h-[210px] overflow-x-auto rounded-lg border border-gray-200 bg-white">
      <table
        className={`w-full table-fixed text-sm ${
          customerMode === "adjustment" || customerMode === "demo"
            ? "min-w-[650px]"
            : "min-w-[820px]"
        }`}
      >
        <thead className="bg-gray-50 text-xs font-semibold text-gray-600">
          <tr className="border-b border-gray-200">
            <th className="w-[5%] px-2 py-2 text-center">번호</th>
            <th
              className={`${customerMode === "adjustment" ? "w-[37%]" : "w-[29%]"} px-2 py-2 text-left`}
            >
              <span className="flex items-center gap-2">
                <span>품목명</span>
                <span className="whitespace-nowrap text-[11px] font-medium text-gray-500">
                  {new Set(draftLines.map((line) => line.itemId)).size}종 · 총{" "}
                  {draftLines.reduce((sum, line) => sum + line.quantity, 0)}개
                </span>
              </span>
            </th>
            <th className="w-[11%] px-2 py-2 text-center">품목종류</th>
            <th className="w-[10%] px-2 py-2 text-center">출고 유형</th>
            <th className="w-[6%] px-2 py-2 text-center">수량</th>
            {customerMode !== "adjustment" && customerMode !== "demo" && (
              <>
                <th className="w-[9%] px-2 py-2 text-right">단가</th>
                <th className="w-[9%] px-2 py-2 text-right">소계</th>
              </>
            )}
            <th className="w-[13%] px-3 py-2 text-center">
              {isFinalReview ? "확인" : "작업"}
            </th>
          </tr>
        </thead>
        <tbody>
          {couponUseForItemList && (
            <tr className="border-b border-gray-200 bg-brand-50/40">
              <td className="px-2 py-2">
                <span className="mx-auto flex h-5 w-5 items-center justify-center rounded-full bg-brand-500 text-xs font-semibold leading-none text-white">
                  1
                </span>
              </td>
              <td className="px-2 py-2 font-medium text-gray-900">
                {`${getCouponUsageNote(couponUseForItemList).replace(
                  / \d+장 사용$/,
                  "",
                )} 사용`}
              </td>
              <td className="px-2 py-2 text-center text-xs font-medium text-gray-600">
                쿠폰
              </td>
              <td className="px-2 py-2 text-center">
                <span className="inline-flex items-center rounded-md bg-brand-100 px-2 py-1 text-xs font-semibold text-brand-700">
                  쿠폰 사용
                </span>
              </td>
              <td className="px-2 py-2 text-center font-medium text-gray-800">
                {couponUseForItemList.quantity}장
              </td>
              {customerMode !== "adjustment" && customerMode !== "demo" && (
                <>
                  <td className="px-2 py-2 text-right text-gray-500">-</td>
                  <td className="px-2 py-2 text-right font-medium text-gray-500">
                    -
                  </td>
                </>
              )}
              {isFinalReview ? finalReviewCell("coupon") : (
                <td className="px-3 py-2 text-center text-xs font-medium text-gray-400">
                  -
                </td>
              )}
            </tr>
          )}
          {deliveryForItemList && (
            <tr className="border-b border-gray-200 bg-sky-50/50">
              <td className="px-2 py-2">
                <span className="mx-auto flex h-5 w-5 items-center justify-center rounded-full bg-brand-500 text-xs font-semibold leading-none text-white">
                  {Number(Boolean(couponUseForItemList)) + 1}
                </span>
              </td>
              <td className="px-2 py-2 font-medium text-gray-900">
                <div className="flex items-center gap-x-1.5 whitespace-nowrap">
                  <span>{deliveryForItemList.name}</span>
                  {deliveryForItemList.amount > 0 && (
                    <span>({formatAmount(deliveryForItemList.amount)}원)</span>
                  )}
                </div>
              </td>
              <td className="px-2 py-2 text-center text-xs font-medium text-gray-600">
                배송
              </td>
              <td className="px-2 py-2 text-center">
                <span className="inline-flex items-center rounded-md bg-sky-100 px-2 py-1 text-xs font-semibold text-sky-700">
                  배송
                </span>
              </td>
              <td className="px-2 py-2 text-center font-medium text-gray-800">
                1건
              </td>
              {customerMode !== "adjustment" && customerMode !== "demo" && (
                <>
                  <td className="px-2 py-2 text-right text-gray-500">-</td>
                  <td className="px-2 py-2 text-right font-medium text-gray-500">
                    -
                  </td>
                </>
              )}
              {isFinalReview ? finalReviewCell("delivery") : (
                <td className="px-3 py-2 text-center text-xs font-medium text-gray-400">
                  -
                </td>
              )}
            </tr>
          )}
          {stampAccrualForItemList && (
            <tr className="border-b border-gray-200 bg-amber-50/50">
              <td className="px-2 py-2">
                <span className="mx-auto flex h-5 w-5 items-center justify-center rounded-full bg-pink-500 text-xs font-semibold leading-none text-white">
                  {virtualItemCount}
                </span>
              </td>
              <td className="px-2 py-2 font-medium text-gray-900">
                {stampAccrualForItemList.name}
              </td>
              <td className="px-2 py-2 text-center text-xs font-medium text-gray-600">
                스탬프
              </td>
              <td className="px-2 py-2 text-center">
                <span className="inline-flex items-center rounded-md bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-700">
                  {stampAccrualForItemList.amount > 0 ? "적립" : "미적립"}
                </span>
              </td>
              <td className="px-2 py-2 text-center font-medium text-gray-800">
                1건
              </td>
              {customerMode !== "adjustment" && customerMode !== "demo" && (
                <>
                  <td className="px-2 py-2 text-right text-gray-500">-</td>
                  <td className="px-2 py-2 text-right font-medium text-gray-500">
                    -
                  </td>
                </>
              )}
              {isFinalReview ? finalReviewCell("stamp") : (
                <td className="px-3 py-2 text-center text-xs font-medium text-gray-400">
                  -
                </td>
              )}
            </tr>
          )}
          {draftLines.length === 0 ? (
            <tr>
              <td
                colSpan={
                  customerMode === "adjustment" || customerMode === "demo"
                    ? isFinalReview
                      ? 5
                      : 6
                    : isFinalReview
                      ? 7
                      : 8
                }
                className="h-44 px-3 py-2 text-center text-sm text-gray-400"
              >
                추가된 품목이 없습니다.
              </td>
            </tr>
          ) : (
            displayDraftLines.map(({ line, sourceIndex }, index) => (
              <Fragment key={line.id}>
              <tr
                ref={setLineRef(line.id)}
                className={`border-b border-gray-200 last:border-b-0 ${recentlySavedLineId === line.id ? "bg-brand-50" : ""}`}
              >
                <td className="px-2 py-2">
                  <span className="mx-auto flex h-5 w-5 items-center justify-center rounded-full bg-brand-500 text-xs font-semibold leading-none text-white">
                    {index + virtualItemCount + automaticSaleRowsBefore(index) + 1}
                  </span>
                </td>
                <td className="px-2 py-2 font-medium text-gray-900">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
                    <span className="break-words">{line.itemName}</span>
                    {getLineDisplayMemo(line) && (
                      <span className="break-words text-xs font-normal text-gray-500">
                        ({getLineDisplayMemo(line)})
                      </span>
                    )}
                  </div>
                </td>
                <td className="px-2 py-2 text-center text-xs font-medium text-gray-600">
                  {line.itemCategoryName ?? "미분류"}
                </td>
                <td className="px-2 py-2 text-center">
                  <span
                    className={`inline-flex items-center rounded-md px-2 py-1 text-xs font-semibold ${getShipmentTypeClassName(line)}`}
                  >
                    {getShipmentTypeLabel(line)}
                  </span>
                </td>
                <td className="px-2 py-2 text-center font-medium text-gray-800">
                  {line.quantity}개
                </td>
                {customerMode !== "adjustment" && customerMode !== "demo" && (
                  <>
                    <td className="px-2 py-2 text-right text-gray-700">
                      {formatAmount(
                        typeof line.adjustedUnitPrice === "number"
                          ? line.adjustedUnitPrice
                          : line.unitPrice,
                      )}
                      원
                    </td>
                    <td className="px-2 py-2 text-right font-medium text-gray-900">
                      {formatAmount(line.amount)}원
                    </td>
                  </>
                )}
                {isFinalReview ? finalReviewCell(`line:${line.id}`) : (
                <td className="px-3 py-2">
                  <div className="flex items-center justify-center gap-1">
                    <Button
                      type="button"
                      variant="secondary"
                      size="icon-xs"
                      className="h-8 w-8 text-sm"
                      onClick={() => handleEditLine(line)}
                      aria-label={`${line.lineText} 수정`}
                    >
                      ✏️
                    </Button>
                    {getLineDisplayGroup(line) === 2 && <><Button type="button" variant="secondary" size="icon-xs" className="h-8 w-8 text-sm" onClick={() => moveLine(sourceIndex, -1)} disabled={!canMoveLine(sourceIndex, -1)} aria-label={`${line.lineText} 위로 이동`}>↑</Button><Button type="button" variant="secondary" size="icon-xs" className="h-8 w-8 text-sm" onClick={() => moveLine(sourceIndex, 1)} disabled={!canMoveLine(sourceIndex, 1)} aria-label={`${line.lineText} 아래로 이동`}>↓</Button></>}
                    <Button type="button" variant="secondary" size="icon-xs" className="h-8 w-8 text-sm text-gray-500 hover:text-gray-700" onClick={() => setDraftLines((prev) => prev.filter((item) => item.id !== line.id))} aria-label={`${line.lineText} 삭제`}>X</Button>
                  </div>
                </td>
                )}
              </tr>
              {hasAutomaticSaleRowAfter(index) && (() => { const breath = getLiquidBreath(line)!; return liquidSaleRowsForItemList.filter((row) => row.breathType === breath).map((row, rowIndex) => <tr key={`${breath}-${row.name}-${rowIndex}`} className="border-b border-gray-200 bg-emerald-50/50"><td className="px-2 py-2"><span className="mx-auto flex h-5 w-5 items-center justify-center rounded-full bg-brand-500 text-xs font-semibold leading-none text-white">{index + virtualItemCount + automaticSaleRowsBefore(index) + rowIndex + 2}</span></td><td className="px-2 py-2 font-medium text-gray-900">{row.name}</td><td className="px-2 py-2 text-center text-xs font-medium text-gray-600">액상판매</td><td className="px-2 py-2 text-center"><span className="inline-flex items-center rounded-md bg-gray-100 px-2 py-1 text-xs font-semibold text-gray-600">일반판매</span></td><td className="px-2 py-2 text-center font-medium text-gray-800">{row.quantity}건</td>{customerMode !== "adjustment" && customerMode !== "demo" && <><td className="px-2 py-2 text-right text-gray-700">{formatAmount(row.unitPrice)}원</td><td className="px-2 py-2 text-right font-medium text-gray-900">{formatAmount(row.amount)}원</td></>}{isFinalReview ? finalReviewCell(`liquid:${row.breathType}:${row.name}:${rowIndex}`) : <td className="px-3 py-2 text-center text-xs font-medium text-gray-400">-</td>}</tr>); })()}
              </Fragment>
            ))
          )}
          {discountForItemList && (
            <tr className="border-b border-gray-200 bg-rose-50/50">
              <td className="px-2 py-2 text-center font-medium text-rose-600">-</td>
              <td className="px-2 py-2 font-medium text-gray-900">
                {discountForItemList.name}
              </td>
              <td className="px-2 py-2 text-center text-xs font-medium text-gray-600">
                할인
              </td>
              <td className="px-2 py-2 text-center">
                <span className="inline-flex items-center rounded-md bg-rose-100 px-2 py-1 text-xs font-semibold text-rose-700">
                  전체 할인
                </span>
              </td>
              <td className="px-2 py-2 text-center font-medium text-gray-800">-</td>
              {customerMode !== "adjustment" && customerMode !== "demo" && (
                <>
                  <td className="px-2 py-2 text-right text-gray-500">-</td>
                  <td className="px-2 py-2 text-right font-semibold text-rose-600">
                    -{formatAmount(discountForItemList.amount)}원
                  </td>
                </>
              )}
              {isFinalReview ? finalReviewCell("discount") : (
                <td className="px-3 py-2 text-center text-xs font-medium text-gray-400">-</td>
              )}
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );

  const itemListField = step ? (
    <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
      {itemListLabel}
      <div className="min-h-24">{itemListContent}</div>
    </div>
  ) : (
    <div>
      {itemListLabel}
      <div className="min-h-24 rounded-lg bg-gray-50 p-3">
        {itemListContent}
      </div>
    </div>
  );

  const discountField = (
    <div className="grid h-full grid-cols-[108px_minmax(0,1fr)] overflow-hidden rounded-lg border border-gray-200 bg-gray-50">
      <div className="flex h-full items-center justify-center gap-1 whitespace-nowrap border-r border-gray-200 px-2 text-center text-sm font-semibold text-gray-800">
        <span>할인 종류</span>
        <span
          data-manual-key="outbound-discount-type-help"
          aria-hidden="true"
          className="h-6 w-6 shrink-0"
        />
      </div>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_82px] items-center gap-2 p-2">
        <div className="grid grid-cols-3 gap-2">
        {discountOptions.map((option) => (
          <Button
            key={option.value}
            type="button"
            size="sm"
            variant={discountType === option.value ? "primary" : "gray"}
            disabled={
              (option.value === "transfer" && !canUseTransferDiscount) ||
              (option.value === "cash" && !canUseCashDiscount)
            }
            className="flex h-8 items-center justify-center rounded-lg px-2 py-0 text-center text-sm leading-none sm:px-2 sm:py-0 sm:text-sm"
            onClick={() =>
              setDiscountType((current) =>
                current === option.value ? "" : option.value,
              )
            }
          >
            {discountButtonNames[option.value]}
          </Button>
        ))}
        </div>
        <div>
          <div className="flex items-center gap-1">
            <input
              type="text"
              aria-label="할인 금액"
              value={discountAmount}
              onChange={(e) => {
                const v = e.target.value;
                if (v === "" || /^[0-9]+$/.test(v)) {
                  setDiscountAmount(v === "" ? 0 : Number(v));
                }
              }}
              className="h-8 min-w-0 w-full rounded-lg border border-gray-300 bg-white px-3 text-right text-sm focus:border-transparent focus:outline-none focus:ring-2 focus:ring-brand-500"
              placeholder="0"
            />
            <span className="text-sm text-gray-600">원</span>
          </div>
        </div>
      </div>
    </div>
  );

  const amountField = (
    <div>
      <span className="block text-sm font-medium text-gray-700 mb-2">금액</span>
      {hasLiquidPriceChange && savedLiquidSale && liquidSaleCalculation && (
        <div className="mb-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-semibold">액상 판매 기준 금액이 변경되었습니다.</p>
          <p className="mt-1">기존 저장 금액 {formatAmount(savedLiquidSale.amount)}원 · 현재 판매 기준 금액 {formatAmount(liquidSaleCalculation.totalAmount)}원</p>
          <div className="mt-2 flex gap-2"><Button type="button" size="xs" variant={editLiquidPriceMode === "saved" ? "primary" : "gray"} onClick={() => setEditLiquidPriceMode("saved")}>이전 금액으로 저장하기</Button><Button type="button" size="xs" variant={editLiquidPriceMode === "current" ? "primary" : "gray"} onClick={() => setEditLiquidPriceMode("current")}>변경 금액으로 저장하기</Button></div>
        </div>
      )}
      <div className="rounded-lg bg-gray-50 px-3 py-3">
        <p className="text-sm font-semibold text-gray-900">
          {finalAmountExpression || "0"} = {formatAmount(finalAmount)}
        </p>
      </div>
    </div>
  );

  const splitPaymentAmountField =
    paymentMode === "split" && splitPayments.length > 0 ? (
      <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
        <span className="mb-2 block text-sm font-medium text-gray-700">
          분할결제 금액 <span className="text-rose-600">*</span>
        </span>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {splitPayments.map((payment) => (
            <div
              key={payment.paymentType}
              className="grid min-w-0 grid-cols-[minmax(64px,0.8fr)_minmax(90px,1.2fr)] gap-1.5"
            >
              <div className="flex h-11 min-w-0 items-center rounded-lg border border-gray-200 bg-white px-3">
                <span className="truncate text-sm font-semibold text-gray-700">
                  {payment.paymentTypeName}
                </span>
              </div>
              <label className="flex h-11 min-w-0 items-center gap-1 rounded-lg border border-gray-200 bg-white px-2">
                <input
                  type="number"
                  min="0"
                  value={payment.amount || ""}
                  onChange={(event) =>
                    setSplitPayments((current) =>
                      current.map((item) =>
                        item.paymentType === payment.paymentType
                          ? {
                              ...item,
                              amount: Math.max(
                                0,
                                Number(event.target.value) || 0,
                              ),
                            }
                          : item,
                      ),
                    )
                  }
                  placeholder="금액"
                  aria-label={`${payment.paymentTypeName} 결제 금액`}
                  className="min-w-0 flex-1 bg-transparent text-right text-sm outline-none placeholder:text-gray-400"
                />
                <span className="shrink-0 text-xs text-gray-500">원</span>
              </label>
            </div>
          ))}
        </div>
        <div className="mt-3 grid grid-cols-2 overflow-hidden rounded-lg border border-gray-200 bg-white sm:grid-cols-4">
          <div className="border-b border-r border-gray-200 px-3 py-2 sm:border-b-0">
            <p className="text-xs text-gray-500">최종 결제금액</p>
            <p className="mt-0.5 text-sm font-semibold text-gray-900">
              {formatAmount(finalAmount)}원
            </p>
          </div>
          <div className="border-b border-gray-200 px-3 py-2 sm:border-b-0 sm:border-r">
            <p className="text-xs text-gray-500">입력 합계</p>
            <p className="mt-0.5 text-sm font-semibold text-gray-900">
              {formatAmount(splitPaymentTotal)}원
            </p>
          </div>
          <div className="border-r border-gray-200 px-3 py-2">
            <p className="text-xs text-gray-500">
              {splitPaymentDifference < 0 ? "초과 금액" : "남은 금액"}
            </p>
            <p
              className={`mt-0.5 text-sm font-semibold ${
                splitPaymentMatches
                  ? "text-emerald-600"
                  : splitPaymentDifference < 0
                    ? "text-rose-600"
                    : "text-gray-900"
              }`}
            >
              {formatAmount(Math.abs(splitPaymentDifference))}원
            </p>
          </div>
          <div
            className={`px-3 py-2 ${
              splitPaymentMatches ? "bg-emerald-50" : "bg-rose-50"
            }`}
          >
            <p className="text-xs text-gray-500">결제금액 확인</p>
            <p
              className={`mt-0.5 text-sm font-bold ${
                splitPaymentMatches ? "text-emerald-700" : "text-rose-700"
              }`}
            >
              {!hasAmountForEverySplitPayment
                ? "미입력된 결제방식을 확인하세요."
                : splitPaymentMatches
                  ? "일치"
                  : "불일치"}
            </p>
          </div>
        </div>
      </div>
    ) : null;

  const extraNoteField = (
    <div
      className={`grid h-full items-center overflow-hidden rounded-lg border border-gray-200 bg-gray-50 ${
        isNonSalesSpecialCustomer
          ? "grid-cols-[180px_minmax(0,1fr)]"
          : "grid-cols-[72px_minmax(0,1fr)]"
      }`}
    >
      <label className="flex h-full items-center justify-center whitespace-nowrap border-r border-gray-200 px-2 text-center text-sm font-semibold text-gray-800">
        {customerMode === "demo"
          ? "시연용 전체 특이사항"
          : customerMode === "adjustment"
            ? "재고조정 전체 특이사항"
            : "출고 메모"}
      </label>
      <div className="p-2">
        <input
          type="text"
          value={extraNote}
          onChange={(e) => setExtraNote(e.target.value)}
          className="h-8 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm focus:border-transparent focus:outline-none focus:ring-2 focus:ring-brand-500"
          placeholder="출고 특이사항을 입력하세요. (선택)"
        />
      </div>
    </div>
  );

  const stepCustomerSummaryPanel = customerSummary ? (
    <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
      <div className="grid min-h-20 grid-cols-[150px_minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col items-center justify-center bg-gray-50 px-3 py-2 text-center">
          <p className="mb-1 flex items-center justify-center gap-1.5 text-xs font-medium text-gray-600">
            <span className="h-2 w-2 rounded-full bg-brand-500" />
            대상 고객
          </p>
          <p className="block w-full min-w-0 truncate text-base font-semibold text-gray-900">
            {customerSummary.name}
          </p>
          <p className="mt-0.5 text-sm text-gray-600">
            {formatPhoneNumber(customerSummary.phone)}
          </p>
        </div>
        <div className="grid min-w-0 grid-cols-[64px_minmax(0,1fr)] border-l border-gray-200">
          <p className="flex items-center justify-center bg-gray-50 px-2 text-center text-xs font-semibold text-gray-600">
            주소지
          </p>
          <p className="flex min-w-0 items-center whitespace-pre-wrap break-words [overflow-wrap:anywhere] border-l border-gray-200 px-3 py-2 text-sm leading-5 text-gray-800">
            {customerSummary.address?.trim() || "등록 없음"}
          </p>
        </div>
        <div className="grid min-w-0 grid-cols-[64px_minmax(0,1fr)] border-l border-gray-200">
          <p className="flex items-center justify-center bg-gray-50 px-2 text-center text-xs font-semibold text-gray-600">
            특이사항
          </p>
          <p className="flex min-w-0 items-center whitespace-pre-wrap break-words [overflow-wrap:anywhere] border-l border-gray-200 px-3 py-2 text-sm leading-5 text-gray-800">
            {customerSummary.note?.trim() || "등록 없음"}
          </p>
        </div>
      </div>
    </div>
  ) : null;

  if (layout === "split") {
    // 스텝 UI 모드: step 값이 있으면 2단 레이아웃 대신 스텝별 필드만 노출.
    // 컴포넌트는 계속 마운트된 채로 CSS로만 보이거나 숨겨지므로, 스텝을 오가도
    // 매장명/결제유형/품목/할인 등 입력 상태가 그대로 유지된다.
    if (step) {
      return (
        <div>
          {step === 2 && stepCustomerSummaryPanel}
          <div
            className={
              step === 1
                ? `${compactStepOneSpacing ? "mt-2" : "mt-5"} space-y-5`
                : "hidden"
            }
          >
            <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
              {stepOneStoreField}
              {isNonSalesSpecialCustomer ? (
                <div className="rounded-lg border border-gray-200 bg-gray-50 px-4 py-3">
                  <span className="text-sm font-medium text-gray-600">
                    결제 유형
                  </span>
                  <p className="mt-1 font-semibold text-gray-900">
                    특이사항 · 0원 처리
                  </p>
                </div>
              ) : (
                <>
                  {!hideRemoteDeliveryMethods && (customerMode === "normal" && !isEditMode ? (
                    <div ref={stepOneDeliveryRef} className="scroll-mb-16"><fieldset disabled={!hasConfirmedStore} className="disabled:opacity-50">
                      {stepOneDeliveryField}
                    </fieldset></div>
                  ) : hasConfirmedStore && <div ref={stepOneDeliveryRef} className="scroll-mb-16">{stepOneDeliveryField}</div>)}
                  {customerMode === "normal" && !isEditMode ? (
                    <div ref={stepOnePaymentRef} className="scroll-mb-16"><fieldset disabled={!hasConfirmedStore || !hasConfirmedDeliveryMethod || !hasValidDeliveryInfo} className="disabled:opacity-50">
                      {stepOnePaymentField}
                    </fieldset></div>
                  ) : hasConfirmedStore &&
                    hasConfirmedDeliveryMethod &&
                    hasValidDeliveryInfo && (
                      <div ref={stepOnePaymentRef} className="scroll-mb-16">
                        {stepOnePaymentField}
                      </div>
                  )}
                  {hasValidPayment && stepOneAfterPaymentSlot && (
                      <div
                        ref={stepOneAfterPaymentRef}
                        className="scroll-mb-16"
                      >
                        {stepOneAfterPaymentSlot}
                      </div>
                    )}
                  {customerMode === "normal" && !isEditMode && stepOneReservationField ? (
                    <div ref={stepOneReservationRef} className="scroll-mb-16"><fieldset disabled={!hasConfirmedStore || !hasConfirmedDeliveryMethod || !hasValidDeliveryInfo || !hasValidPayment} className="disabled:opacity-50">
                      {stepOneReservationField}
                    </fieldset></div>
                  ) : hasConfirmedStore &&
                    hasConfirmedDeliveryMethod &&
                    hasValidDeliveryInfo &&
                    hasValidPayment && stepOneReservationField && (
                      <div ref={stepOneReservationRef} className="scroll-mb-16">
                        {stepOneReservationField}
                      </div>
                    )}
                  {customerMode === "normal" && !isEditMode && showStampAccrual ? (
                    <div ref={stepOneStampRef} className="scroll-mb-16"><fieldset disabled={!hasConfirmedStore || !hasConfirmedDeliveryMethod || !hasValidDeliveryInfo || !hasValidPayment || !hasSelectedShipmentTiming} className="disabled:opacity-50">
                      {stepOneStampField}
                    </fieldset></div>
                  ) : hasConfirmedStore &&
                    hasConfirmedDeliveryMethod &&
                    hasValidDeliveryInfo &&
                    hasValidPayment && hasSelectedShipmentTiming &&
                    showStampAccrual &&
                    customerMode !== "x" && (
                      <div ref={stepOneStampRef} className="scroll-mb-16">
                        {stepOneStampField}
                      </div>
                    )}
                </>
              )}
            </div>
          </div>
          <div className={step === 2 || step === 3 ? "mt-2.5 space-y-2.5" : "hidden"}>
            {step === 2 && <>
            {customerSummary && reservationSlot && (
              <div className="min-w-0">{reservationSlot}</div>
            )}
            <div className="min-w-0 space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-3">
              <div className="[&>div]:border-0 [&>div]:bg-transparent [&>div]:p-0">
                {itemSelectionField}
              </div>
              {itemListContent}
            </div>
            </>}
            {step === 3 && showFinalItemList && (
              <div className="min-w-0 rounded-lg border border-gray-200 bg-gray-50 p-3">
                {itemListContent}
              </div>
            )}
            {step === 2 && <>
            {customerSummary ? (
              <div className={`grid grid-cols-1 gap-3 lg:items-stretch ${isNonSalesSpecialCustomer ? "" : transferPayerSlot ? "lg:grid-cols-[minmax(0,1.14fr)_minmax(250px,0.86fr)_minmax(0,1.1fr)]" : "lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]"}`}>
                {!isNonSalesSpecialCustomer && (
                  <div className="min-w-0">{discountField}</div>
                )}
                {transferPayerSlot && <div className="min-w-0">{transferPayerSlot}</div>}
                <div className="min-w-0">{extraNoteField}</div>
              </div>
            ) : (
              <div
                className={`grid grid-cols-1 gap-3 lg:items-stretch ${
                  isNonSalesSpecialCustomer
                    ? ""
                    : "lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1fr)]"
                }`}
              >
                {!isNonSalesSpecialCustomer && (
                  <div className="min-w-0">{discountField}</div>
                )}
                {!isNonSalesSpecialCustomer && (
                  <div className="min-w-0">{reservationSlot}</div>
                )}
                <div className="min-w-0">{extraNoteField}</div>
              </div>
            )}
            {splitPaymentAmountField}
            </>}
          </div>
        </div>
      );
    }

    return (
      <div className="space-y-5">
        <div className="lg:sticky lg:top-0 lg:z-10 lg:bg-white lg:pb-4 lg:border-b lg:border-gray-100">
          <div className="grid grid-cols-1 gap-x-8 gap-y-5 lg:grid-cols-2 lg:items-stretch">
            <div className="min-w-0">{leftPanelExtra}</div>
            <div className="min-w-0">{itemSelectionField}</div>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-x-8 gap-y-5 lg:grid-cols-2 lg:items-start">
          <div className="min-w-0 space-y-5">
            {storeField}
            {paymentField}
            {stampCountField}
            {discountField}
          </div>
          <div className="min-w-0 space-y-5">
            {itemListField}
            {amountField}
            {extraNoteField}
            {rightPanelExtra}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {leftPanelExtra}
      {storeField}
      {paymentField}
      {stampCountField}
      {itemSelectionField}
      {itemListField}
      {discountField}
      {amountField}
      {extraNoteField}
      {rightPanelExtra}
    </div>
  );
}
