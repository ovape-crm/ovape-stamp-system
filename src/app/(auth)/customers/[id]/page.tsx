"use client";

import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCustomer } from "@/app/_domains/_customer/_hooks/useCustomer";
import { useLogsByCustomerId } from "@/app/_domains/_log/_hooks/useLogsByCustomerId";
import { getCustomerLogById, getLogsByCustomer } from "@/app/_domains/_log/_services/logService";
import type { CustomersLogsResType } from "@/app/_domains/_log/_types/log.types";
import NotFoundView from "@/app/_components/NotFoundView";
import CustomerInfo from "./_components/CustomerInfo";
import StampSection from "./_components/StampSection";
import CustomerEditModal from "./_components/CustomerEditModal";
import Loading from "@/app/_components/Loading";
import toast from "react-hot-toast";
import { useModal } from "@/app/_contexts/ModalContext";
import {
  deleteCustomer,
  updateCustomerWithAdultVerification,
} from "@/app/_domains/_customer/_services/customerService";
import Button from "@/app/_components/Button";
import { useUser } from "@/app/_contexts/UserContext";
import { useEffect, useState } from "react";
import { LogCategoryEnum, LogCategoryEnumType } from "@/app/_enums/enums";
import CustomersDetailStampsHistories from "./_components/CustomersDetailStampsHistories";
import CustomersDetailUpdateHistories from "./_components/CustomersDetailUpdateHistories";
// import CustomersDetailRemarkHistories from './_components/CustomersDetailRemarkHistories';
import CustomerAfterServices from "./_components/CustomerAfterServices";
import RemarkLogCreateModal from "./_components/RemarkLogCreateModal";
import {
  addStamp,
  confirmReservationStamp,
} from "@/app/_domains/_stamp/_services/stampService";
// import { createLog } from '@/app/_domains/_log/_services/logService';
import { PaymentTypeEnum } from "@/app/_enums/enums";
import { customerKeys } from "@/app/_domains/_customer/_queryKeys/customerKeys";
import { logKeys } from "@/app/_domains/_log/_queryKeys/logKeys";
import {
  isSpecialCustomer as checkSpecialCustomer,
  isXCustomer,
} from "@/app/_domains/_customer/_utils/specialCustomer";
import type { GenderType } from "@/app/_domains/_customer/_types/customer.types";
import { createCustomerFollowUpRemark } from "@/app/_domains/_customer/_services/customerFollowUpRemarkService";
import { resolveCurrentWorkerName } from "@/app/_domains/_workJournal/_utils/currentWorker";
import { getOpenCustomerFollowUpRemarks } from "@/app/_domains/_customer/_services/customerFollowUpRemarkService";
import CustomerFollowUpRemarkModal from "./_components/CustomerFollowUpRemarkModal";
import { formatFollowUpRemarkNote } from "@/app/_domains/_customer/_utils/followUpRemarkNote";

const PAGE_SIZE = 10;

export default function CustomerDetailPage() {
  const { isAdmin, user } = useUser();
  const params = useParams();
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const customerId = params.id as string;
  const { open, close } = useModal();
  const queryClient = useQueryClient();
  const { customer, isLoading, error } = useCustomer(customerId);
  const isSpecialCustomer = customer
    ? checkSpecialCustomer(customer.name, customer.phone, customer.is_stamp_eligible ?? true)
    : false;
  const canShowAfterServiceHistory =
    !isSpecialCustomer || customer?.name.trim() === "매장제품 A/S";
  const [isFollowUpAlertOpen, setIsFollowUpAlertOpen] = useState(true);
  const [followUpDecision, setFollowUpDecision] = useState<'later' | 'now' | null>(null);
  const [selectedFollowUpRemarkId, setSelectedFollowUpRemarkId] = useState<string | null>(null);
  const followUpQuery = useQuery({
    queryKey: ['customer-follow-up-remarks', customerId],
    queryFn: () => getOpenCustomerFollowUpRemarks(customerId),
    enabled: Boolean(customerId),
  });
  const selectedFollowUpRemark = followUpQuery.data?.find(
    (remark) => remark.id === searchParams.get('followUpRemarkId') || remark.id === selectedFollowUpRemarkId,
  ) ?? followUpQuery.data?.[0];

  const [logCategory, setLogCategory] = useState<LogCategoryEnumType["value"]>(
    LogCategoryEnum.STAMP.value,
  );
  const [historySearch, setHistorySearch] = useState("");
  useEffect(() => {
    const current = pathname?.split("/").pop();
    const allowed = isSpecialCustomer
      ? canShowAfterServiceHistory
        ? ["integrated", "after-services"]
        : ["integrated"]
      : ["integrated", "reservations", "customers", "after-services"];
    if (!pathname?.includes("/history/")) return;
    if (!current || !allowed.includes(current)) {
      router.replace(`/customers/${customerId}/history/integrated`);
      return;
    }
    setLogCategory(
      current === "reservations"
        ? LogCategoryEnum.RESERVATION.value
        : current === "customers"
          ? LogCategoryEnum.CUSTOMER.value
          : LogCategoryEnum.STAMP.value,
    );
  }, [canShowAfterServiceHistory, customerId, isSpecialCustomer, pathname, router]);
  const selectHistoryTab = (next: LogCategoryEnumType["value"]) => {
    const route = next === LogCategoryEnum.RESERVATION.value ? "reservations" : next === LogCategoryEnum.CUSTOMER.value ? "customers" : "integrated";
    router.push(`/customers/${customerId}/history/${route}`);
  };
  const isAfterServiceTab = pathname?.endsWith("/history/after-services");
  const selectAfterServiceTab = () =>
    router.push(`/customers/${customerId}/history/after-services`);

  const {
    logs,
    isLoading: logsLoading,
    error: logsError,
    loadMore,
    hasMore,
    removeItem: removeLog,
    updateItem: updateLog,
  } = useLogsByCustomerId(customerId, PAGE_SIZE, logCategory);

  const historyLogId = searchParams.get("historyLogId");
  const searchAllIntegrated = !isAfterServiceTab &&
    logCategory === LogCategoryEnum.STAMP.value && Boolean(historySearch.trim());
  const loadFullIntegrated = !isAfterServiceTab && logCategory === LogCategoryEnum.STAMP.value && (searchAllIntegrated || Boolean(historyLogId));
  const allIntegratedLogs = useQuery({
    queryKey: [...logKeys.byCustomer(customerId, LogCategoryEnum.STAMP.value), "search-all"],
    enabled: Boolean(customerId) && loadFullIntegrated,
    queryFn: async () => {
      const pageSize = 500;
      const result: CustomersLogsResType = [];
      for (let offset = 0; ; offset += pageSize) {
        const page = await getLogsByCustomer(LogCategoryEnum.STAMP.value, customerId, pageSize, offset);
        result.push(...page);
        if (page.length < pageSize) return result;
      }
    },
  });
  const linkedHistory = useQuery({
    queryKey: [...logKeys.byCustomer(customerId, LogCategoryEnum.STAMP.value), "linked", historyLogId],
    queryFn: () => getCustomerLogById(customerId, historyLogId!),
    enabled: Boolean(customerId && historyLogId) && !isAfterServiceTab && logCategory === LogCategoryEnum.STAMP.value,
  });
  useEffect(() => {
    if (!customer || !historyLogId || !linkedHistory.data || !allIntegratedLogs.data || allIntegratedLogs.isFetching || historySearch.trim() || isAfterServiceTab || logCategory !== LogCategoryEnum.STAMP.value) return;
    const frame = requestAnimationFrame(() => document.getElementById(`history-${historyLogId}`)?.scrollIntoView({ behavior: "smooth", block: "center" }));
    return () => cancelAnimationFrame(frame);
  }, [customer, historyLogId, linkedHistory.data, allIntegratedLogs.data, allIntegratedLogs.isFetching, historySearch, isAfterServiceTab, logCategory]);

  // const {
  //   logs: remarkLogs,
  //   isLoading: remarkLogsLoading,
  //   error: remarkLogsError,
  //   loadMore: loadMoreRemarks,
  //   hasMore: hasMoreRemarks,
  //   removeItem: removeRemarkLog,
  // } = useLogsByCustomerId(customerId, PAGE_SIZE, LogCategoryEnum.REMARK.value);

  const handleUpdate = () => {
    queryClient.invalidateQueries({
      queryKey: customerKeys.detail(customerId),
    });
    queryClient.invalidateQueries({
      queryKey: logKeys.byCustomer(customerId, logCategory),
    });
    queryClient.invalidateQueries({
      queryKey: logKeys.byCustomer(customerId, LogCategoryEnum.REMARK.value),
    });
    queryClient.invalidateQueries({
      queryKey: logKeys.lists(),
    });
    queryClient.invalidateQueries({
      queryKey: customerKeys.afterServices(customerId),
    });
  };

  const handleEditCustomer = async (values: {
    name: string;
    phone: string;
    gender: GenderType;
    is_stamp_eligible: boolean;
    adult_verification_method: "" | "physical_id" | "bbaton";
    adult_verification_request_id?: string;
    address?: string;
    note?: string;
  }) => {
    try {
      const {
        adult_verification_method,
        adult_verification_request_id,
        ...customerUpdates
      } = values;
      await updateCustomerWithAdultVerification(customerId, customerUpdates, {
        method: adult_verification_method as "physical_id" | "bbaton",
        requestId: adult_verification_request_id,
      });
      toast.success("고객 정보가 수정되었습니다.");
      close();
      handleUpdate();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (error: any) {
      if (error.message === "DUPLICATE_CUSTOMER") {
        toast.error("이미 존재하는 전화번호입니다.");
      } else {
        toast.error("고객 정보 수정에 실패했습니다.");
      }
    }
  };

  const handleDeleteCustomer = async () => {
    if (!isAdmin) {
      return;
    }
    try {
      await deleteCustomer(customerId);
      toast.success("고객 정보가 삭제되었습니다.");
      close();
      router.push("/customers");
      handleUpdate();
    } catch {
      toast.error("고객 정보 삭제에 실패했습니다.");
    }
  };

  const handleConfirmReservation = async (logId: string) => {
    await confirmReservationStamp(logId);
    // 확정 시 스탬프 개수 및 출고/예약 이력(고객 상세 탭 + 이력 페이지) 갱신
    queryClient.invalidateQueries({
      queryKey: customerKeys.detail(customerId),
    });
    queryClient.invalidateQueries({
      queryKey: logKeys.byCustomerAll(customerId),
    });
    queryClient.invalidateQueries({
      queryKey: logKeys.lists(),
    });
  };

  const handleCreateRemarkLog = async (note: string) => {
    try {
      await addStamp(customerId, 0, note, PaymentTypeEnum.REMARK.value);
      toast.success("특이사항이 추가되었습니다.");
      close();
      handleUpdate();
    } catch (error) {
      console.error("Failed to create remark log:", error);
      toast.error("특이사항 추가에 실패했습니다.");
    }
  };

  const handleCreateFollowUpRemark = async (note: string) => {
    try {
      const authorName = isAdmin ? '관리자' : await resolveCurrentWorkerName() || '직원';
      await Promise.all([
        createCustomerFollowUpRemark({ customerId, content: note, authorName }),
        addStamp(customerId, 0, formatFollowUpRemarkNote(note), PaymentTypeEnum.REMARK.value),
      ]);
      toast.success('처리 필요 특이사항이 등록되었습니다.');
      close();
      // 등록 직후에는 현재 화면의 처리 선택을 다시 열지 않는다.
      // 고객 상세에 다시 진입할 때 초기 알림이 미처리 항목을 안내한다.
      setIsFollowUpAlertOpen(false);
      await followUpQuery.refetch();
      handleUpdate();
    } catch (error) {
      console.error('Failed to create customer follow-up remark:', error);
      toast.error('처리 필요 특이사항 등록에 실패했습니다.');
    }
  };

  const openFollowUpProcessing = (remark: NonNullable<typeof followUpQuery.data>[number]) => {
    open({
      content: <CustomerFollowUpRemarkModal remark={remark} isAdmin={isAdmin} onCancel={close} onSuccess={() => {
        close();
        setIsFollowUpAlertOpen(false);
        void followUpQuery.refetch().then((result) => {
          setIsFollowUpAlertOpen((result.data?.length ?? 0) > 0);
        });
        handleUpdate();
      }} />,
      options: { dismissOnBackdrop: false, dismissOnEsc: true },
    });
  };

  if (isLoading) {
    return (
      <div className="flex justify-center items-center min-h-screen">
        <Loading size="lg" text="고객 정보 불러오는 중..." />
      </div>
    );
  }

  if (error || !customer) {
    return <NotFoundView full={false} />;
  }

  const stampCount = isXCustomer(customer.name, customer.phone)
    ? 0
    : customer.stamps?.[0]?.count || 0;
  const normalizedHistorySearch = historySearch
    .normalize("NFC")
    .trim()
    .toLocaleLowerCase("ko-KR");
  const historySearchTerms = normalizedHistorySearch
    .split(/\s+/)
    .filter(Boolean);
  const searchSourceLogs = loadFullIntegrated ? allIntegratedLogs.data ?? [] : logs;
  const filteredLogs = normalizedHistorySearch
    ? searchSourceLogs.filter((log) => {
        const searchableContent = [
          log.action,
          log.note,
          log.users?.name,
          JSON.stringify(log.jsonb ?? {}),
        ]
          .filter(Boolean)
          .join(" ")
          .normalize("NFC")
          .toLocaleLowerCase("ko-KR");
        return historySearchTerms.every((term) =>
          searchableContent.includes(term),
        );
      })
    : searchSourceLogs;
  if (
    (customer.name.trim() === "재고조정" && user?.oss_role !== "master") ||
    (customer.name.trim() === "매장제품 A/S" &&
      user?.oss_role !== "master" &&
      user?.oss_role !== "admin")
  ) {
    return <NotFoundView full={false} />;
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-10">
      {isFollowUpAlertOpen && (followUpQuery.data?.length ?? 0) > 0 && (
        <div className="fixed inset-0 z-[2300] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-gray-950/55 backdrop-blur-[2px]" />
          <section role="alertdialog" aria-modal="true" aria-labelledby="follow-up-alert-title" className="relative z-10 w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl">
            {followUpDecision ? (
              <>
                <h2 id="follow-up-alert-title" className="text-lg font-bold text-gray-900">{followUpDecision === 'later' ? '나중에 처리하시겠습니까?' : '지금 처리하시겠습니까?'}</h2>
                <p className="mt-2 text-sm text-gray-600">{followUpDecision === 'later' ? '미처리 현황과 고객 상세에서 다시 확인할 수 있습니다.' : '처리할 특이사항을 선택해 주세요.'}</p>
                {followUpDecision === 'now' && (
                  <div className="mt-4 max-h-56 space-y-2 overflow-y-auto">
                    {followUpQuery.data?.map((remark) => (
                      <button key={remark.id} type="button" onClick={() => setSelectedFollowUpRemarkId(remark.id)} className={`w-full rounded-xl border p-3 text-left transition ${selectedFollowUpRemark?.id === remark.id ? 'border-amber-400 bg-amber-50' : 'border-gray-200 bg-white hover:border-amber-300'}`}>
                        <p className="text-xs font-bold text-gray-700">{new Intl.DateTimeFormat('ko-KR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(remark.created_at))} · {remark.created_by_name}</p>
                        <p className="mt-1 whitespace-pre-wrap break-words text-sm text-gray-900">{remark.content}</p>
                      </button>
                    ))}
                  </div>
                )}
                <div className="mt-5 flex justify-end gap-2">
                  <Button size="sm" variant="gray" onClick={() => setFollowUpDecision(null)}>취소</Button>
                  <Button size="sm" disabled={followUpDecision === 'now' && !selectedFollowUpRemark} onClick={() => {
                    if (followUpDecision === 'later') setIsFollowUpAlertOpen(false);
                    else {
                      setIsFollowUpAlertOpen(false);
                      if (selectedFollowUpRemark) openFollowUpProcessing(selectedFollowUpRemark);
                    }
                    setFollowUpDecision(null);
                  }}>확인</Button>
                </div>
              </>
            ) : (
              <>
                <h2 id="follow-up-alert-title" className="text-lg font-bold text-gray-900">처리 필요 특이사항이 {followUpQuery.data?.length}건 있습니다.</h2>
                <p className="mt-2 whitespace-pre-line text-sm text-gray-600">처리하기 전에는 다른 작업을 진행할 수 없습니다.{"\n"}지금 처리하거나 나중에 처리할지 선택하세요.</p>
                <div className="mt-4 max-h-56 space-y-2 overflow-y-auto">
                  {followUpQuery.data?.map((remark) => (
                    <article key={remark.id} className="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2.5">
                      <p className="text-xs font-bold text-amber-800">
                        최초 작성 · {new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(remark.created_at))} · {remark.created_by_name}
                      </p>
                      <p className="mt-1 whitespace-pre-wrap break-words text-sm text-gray-900">{remark.content}</p>
                    </article>
                  ))}
                </div>
                <div className="mt-5 flex justify-end gap-2">
                  <Button size="sm" variant="gray" onClick={() => setFollowUpDecision('later')}>나중에 처리</Button>
                  <Button size="sm" onClick={() => setFollowUpDecision('now')}>지금 처리</Button>
                </div>
              </>
            )}
          </section>
        </div>
      )}
      {/* 헤더 */}
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl sm:text-3xl font-bold bg-gradient-to-r from-brand-600 to-brand-700 bg-clip-text text-transparent">
          고객 상세
        </h1>
        <Button onClick={() => router.push("/customers")} variant="tertiary">
          ← 목록으로
        </Button>
      </div>

      {!isFollowUpAlertOpen && (followUpQuery.data?.length ?? 0) > 0 && (
        <div className="mb-6 flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-bold text-amber-900">처리 필요 특이사항 {followUpQuery.data?.length}건</p>
            <p className="mt-0.5 text-xs text-amber-800">미처리 건은 고객 상세를 나가기 전에도 여기서 바로 처리할 수 있습니다.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(followUpQuery.data?.length ?? 0) > 1 && followUpQuery.data?.map((remark, index) => <button key={remark.id} type="button" onClick={() => setSelectedFollowUpRemarkId(remark.id)} className={`cursor-pointer rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${selectedFollowUpRemark?.id === remark.id ? 'border-amber-500 bg-white text-amber-800' : 'border-amber-200 bg-amber-50 text-amber-700 hover:bg-white'}`}>{index + 1}번</button>)}
            <Button size="sm" onClick={() => selectedFollowUpRemark && openFollowUpProcessing(selectedFollowUpRemark)}>처리하기</Button>
          </div>
        </div>
      )}

      {/* 메인 컨텐츠 */}
      <div className="flex flex-col md:flex-row gap-4 md:gap-6 mb-6 items-stretch">
        <div className="flex-1 self-stretch">
          <CustomerInfo
            customer={customer}
            onEdit={() => {
              if (customer) {
                open({
                  content: (
                    <CustomerEditModal
                      isAdmin={isAdmin}
                      customer={customer}
                      onSubmit={handleEditCustomer}
                      onDelete={handleDeleteCustomer}
                      onCancel={close}
                    />
                  ),
                  options: { dismissOnBackdrop: false, dismissOnEsc: true },
                });
              }
            }}
          />
        </div>
        <div className="flex-1 self-stretch">
          <StampSection
            stampCount={stampCount}
            autoOpenOutbound={searchParams.get("openOutbound") === "1"}
            onAutoOpenHandled={() =>
              router.replace(`/customers/${customerId}`, { scroll: false })
            }
            target={{
              id: customerId,
              name: customer.name,
              phone: customer.phone,
              address: customer.address,
              gender: customer.gender,
              is_stamp_eligible: customer.is_stamp_eligible,
              note: customer.note,
            }}
            onUpdate={handleUpdate}
            onAddRemark={() =>
              open({
                content: (
                  <RemarkLogCreateModal
                    onSubmit={handleCreateRemarkLog}
                    onSubmitFollowUp={handleCreateFollowUpRemark}
                    onCancel={close}
                  />
                ),
                options: { dismissOnBackdrop: false, dismissOnEsc: true },
              })
            }
          />
        </div>
      </div>

      {/* 로그 섹션 */}
      <div className="mb-6">
        <div className="bg-white rounded-lg shadow-sm border border-brand-100 p-4">
          <div className="mb-3 pb-2 border-b border-brand-100 flex gap-2 text-xs">
            <Button
              variant={
                !isAfterServiceTab &&
                logCategory === LogCategoryEnum.STAMP.value
                  ? "primary"
                  : "secondary"
              }
              size="sm"
              onClick={() => selectHistoryTab(LogCategoryEnum.STAMP.value)}
            >
              통합 이력
            </Button>
            {!isSpecialCustomer && (
              <Button
                variant={
                  logCategory === LogCategoryEnum.RESERVATION.value
                    ? "primary"
                    : "secondary"
                }
                size="sm"
                onClick={() => selectHistoryTab(LogCategoryEnum.RESERVATION.value)}
              >
                예약 이력
              </Button>
            )}
            {/* <Button
              variant={logCategory === LogCategoryEnum.REMARK.value ? 'primary' : 'secondary'}
              size="sm"
              onClick={() => setLogCategory(LogCategoryEnum.REMARK.value)}
            >
              특이사항
            </Button> */}
            {!isSpecialCustomer && (
              <Button
                variant={
                  logCategory === LogCategoryEnum.CUSTOMER.value
                    ? "primary"
                    : "secondary"
                }
                size="sm"
                onClick={() => selectHistoryTab(LogCategoryEnum.CUSTOMER.value)}
              >
                고객 이력
              </Button>
            )}
            {canShowAfterServiceHistory && (
              <Button
                variant={isAfterServiceTab ? "primary" : "secondary"}
                size="sm"
                onClick={selectAfterServiceTab}
              >
                A/S 이력
              </Button>
            )}
          </div>
          {!isAfterServiceTab && <div className="mb-3">
            <div className="relative">
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400"
              >
                <path strokeLinecap="round" d="m21 21-4.35-4.35m2.1-5.4a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Z" />
              </svg>
              <input
                value={historySearch}
                onChange={(event) => setHistorySearch(event.target.value)}
                placeholder="품목명, 메모, 이력 내용 검색"
                aria-label="고객 이력 검색"
                className="w-full rounded-lg border border-gray-300 bg-white py-2.5 pl-9 pr-10 text-sm font-medium text-gray-900 shadow-sm outline-none transition placeholder:font-normal placeholder:text-gray-500 hover:border-brand-300 focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
              />
              {historySearch && (
                <button
                  type="button"
                  onClick={() => setHistorySearch("")}
                  aria-label="이력 검색어 지우기"
                  className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-gray-100 text-base font-medium text-gray-500 transition hover:bg-gray-200 hover:text-gray-700 active:bg-gray-300"
                >
                  ×
                </button>
              )}
            </div>
          </div>}
          {isAfterServiceTab ? (
            <CustomerAfterServices customerId={customerId} />
          ) : <div className="space-y-2.5">
            {historyLogId && logCategory === LogCategoryEnum.STAMP.value && linkedHistory.isSuccess && !linkedHistory.data && <p className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm text-gray-600">요청한 출고 이력을 찾을 수 없습니다.</p>}
            {historyLogId && logCategory === LogCategoryEnum.STAMP.value && linkedHistory.isError && <p className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm text-gray-600">요청한 출고 이력을 불러오지 못했습니다.</p>}
            {(logCategory === LogCategoryEnum.STAMP.value ||
              logCategory === LogCategoryEnum.RESERVATION.value) && (
              <CustomersDetailStampsHistories
                targetUser={{
                  // URL 기반 고객 상세 캐시 키와 같은 문자열 ID를 전달한다.
                  // DB 응답의 숫자 ID를 그대로 쓰면 삭제 후 캐시 갱신 키가 달라진다.
                  id: customerId,
                  phone: customer.phone,
                  name: customer.name,
                  gender: customer.gender,
                  is_stamp_eligible: customer.is_stamp_eligible,
                  address: customer.address,
                  note: customer.note,
                }}
                logs={filteredLogs}
                highlightedLogId={logCategory === LogCategoryEnum.STAMP.value ? historyLogId : null}
                isLoading={loadFullIntegrated ? allIntegratedLogs.isFetching : logsLoading}
                error={loadFullIntegrated && allIntegratedLogs.isError ? "이력을 불러오지 못했습니다." : logsError}
                isAdmin={isAdmin}
                isMaster={user?.oss_role === "master"}
                showCopyButton={false}
                onDeleteLog={removeLog}
                onUpdateLog={(id, updater) => {
                  updateLog(id, updater);
                  void queryClient.invalidateQueries({
                    queryKey: [...logKeys.byCustomer(customerId, LogCategoryEnum.STAMP.value), "search-all"],
                  });
                  void queryClient.invalidateQueries({ queryKey: [...logKeys.byCustomer(customerId, LogCategoryEnum.STAMP.value), "linked"] });
                }}
                isReservation={
                  logCategory === LogCategoryEnum.RESERVATION.value
                }
                onConfirmReservation={handleConfirmReservation}
              />
            )}
            {logCategory === LogCategoryEnum.CUSTOMER.value && (
              <CustomersDetailUpdateHistories
                logs={filteredLogs}
                isLoading={logsLoading}
                error={logsError}
                isAdmin={isAdmin}
                onDeleteLog={removeLog}
              />
            )}
          </div>}
        </div>
        {!isAfterServiceTab && logCategory !== LogCategoryEnum.REMARK.value &&
          hasMore && !loadFullIntegrated &&
          !logsLoading && (
            <div className="mt-4 flex justify-center">
              <Button
                onClick={async () => {
                  const added = await loadMore();
                  if (added > 0) toast.success(`${added}개 더 불러오기 성공!`);
                }}
                variant="secondary"
                size="sm"
              >
                더 불러오기
              </Button>
            </div>
          )}
        {/* {logCategory === LogCategoryEnum.REMARK.value &&
          hasMoreRemarks &&
          !remarkLogsLoading && (
            <div className="mt-4 flex justify-center">
              <Button
                onClick={async () => {
                  const added = await loadMoreRemarks();
                  if (added > 0) toast.success(`${added}개 더 불러오기 성공!`);
                }}
                variant="secondary"
                size="sm"
              >
                더 불러오기
              </Button>
            </div>
          )} */}
      </div>

    </div>
  );
}
