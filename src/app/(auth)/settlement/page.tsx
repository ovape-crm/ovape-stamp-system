"use client";
import ManagedTabs from "@/app/_components/ManagedTabs";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import Loading from "@/app/_components/Loading";
import { useUser } from "@/app/_contexts/UserContext";
import SettlementReport from "../cash-management/_components/SettlementReport";
import SettlementExpenseManager from "./_components/SettlementExpenseManager";
import SettlementCostManagement from "./_components/SettlementCostManagement";
import ComprehensiveSettlement from "./_components/ComprehensiveSettlement";

type SettlementTab =
  "report" | "expenses" | "cost-management" | "comprehensive";
const settlementTabs: ReadonlyArray<readonly [SettlementTab, string]> = [
  ["report", "정산보고서"],
  ["expenses", "기타비용 관리"],
  ["cost-management", "원가 관리"],
  ["comprehensive", "종합 정산"],
];

export default function SettlementPage() {
  const router = useRouter();
  const pathname = usePathname();
  const { user, isLoading } = useUser();
  const [activeTab, setActiveTab] = useState<SettlementTab>("report");
  useEffect(() => {
    const tab = pathname?.split("/").pop();
    const resolved = tab === "expenses" || tab === "cost-management" || tab === "comprehensive" || tab === "report" ? tab : "report";
    if (pathname === "/settlement" || resolved !== tab) {
      router.replace(`/settlement/${resolved}`);
      return;
    }
    setActiveTab(resolved);
  }, [pathname, router]);
  if (isLoading) return <Loading text="권한을 확인하는 중..." />;
  if (user?.oss_role !== "master") {
    return (
      <main className="mx-auto max-w-xl px-4 py-16 text-center">
        <h1 className="text-lg font-bold text-gray-900">
          접근 권한이 없습니다.
        </h1>
        <p className="mt-2 text-sm text-gray-500">
          정산은 마스터 계정만 사용할 수 있습니다.
        </p>
        <button
          type="button"
          onClick={() => router.replace("/")}
          className="mt-5 cursor-pointer rounded-lg bg-brand-500 px-4 py-2 text-sm font-semibold text-white"
        >
          돌아가기
        </button>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6 lg:px-8">
      <ManagedTabs tabs={settlementTabs.map(([value, label]) => ({ value, label }))} active={activeTab} onSelect={(value) => router.push(`/settlement/${value}`)} orderKey="settlement-tab-order" hiddenKey="settlement-hidden-tabs" canManage ariaLabel="정산 메뉴" />
      {activeTab === "report" ? (
        <SettlementReport />
      ) : activeTab === "expenses" ? (
        <SettlementExpenseManager />
      ) : activeTab === "cost-management" ? (
        <SettlementCostManagement />
      ) : (
        <ComprehensiveSettlement />
      )}
    </main>
  );
}
