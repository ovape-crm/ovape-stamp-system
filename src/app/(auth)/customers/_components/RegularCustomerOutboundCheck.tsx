"use client";

import { useState } from "react";
import Button from "@/app/_components/Button";
import TaggedContent from "@/app/_components/TaggedContent";
import { formatPhoneNumber } from "@/app/_utils/utils";

export default function RegularCustomerOutboundCheck ({
  name,
  phone,
  note,
  onCancel,
  onConfirm,
}: {
  name: string;
  phone: string;
  note?: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const [checked, setChecked] = useState(false);
  const [noteConfirmation, setNoteConfirmation] = useState("");
  const hasNote = Boolean(note?.trim());

  return (
    <div className="flex flex-col gap-5" role="dialog" aria-modal="true" aria-labelledby="outbound-customer-check-title">
      <div>
        <h2 id="outbound-customer-check-title" className="text-base font-semibold text-gray-900">출고 대상 고객 확인</h2>
        <p className="mt-1 text-sm text-gray-500">고객님께 직접 확인한 정보와 아래 내용이 같은지 확인해 주세요.</p>
      </div>

      <dl className="overflow-hidden rounded-xl border border-gray-200 bg-gray-50/70">
        <div className="grid grid-cols-[100px_minmax(0,1fr)] border-b border-gray-200 px-4 py-3 text-sm">
          <dt className="font-medium text-gray-600">고객명</dt>
          <dd className="break-words font-semibold text-gray-900">{name}</dd>
        </div>
        <div className="grid grid-cols-[100px_minmax(0,1fr)] px-4 py-3 text-sm">
          <dt className="font-medium text-gray-600">핸드폰번호</dt>
          <dd className="break-words font-semibold text-gray-900">{formatPhoneNumber(phone)}</dd>
        </div>
      </dl>

      <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-gray-200 bg-white p-4 transition hover:border-brand-300 hover:bg-brand-50/40">
        <span className="min-w-0 flex-1 text-sm font-medium leading-6 text-gray-800">위의 정보가 맞는지 고객님께 확인해주세요.</span>
        <input type="checkbox" checked={checked} onChange={(event) => setChecked(event.target.checked)} className="h-5 w-5 shrink-0 cursor-pointer accent-brand-500" />
      </label>

      {hasNote && <div className="space-y-3">
        <div className="grid grid-cols-[100px_minmax(0,1fr)] rounded-xl border border-gray-200 bg-gray-50/70 px-4 py-3 text-sm">
          <span className="font-medium text-gray-600">특이사항</span>
          <div className="whitespace-pre-wrap break-words font-semibold text-gray-900"><TaggedContent content={note ?? ""} /></div>
        </div>
        <input
          type="text"
          value={noteConfirmation}
          onChange={(event) => setNoteConfirmation(event.target.value)}
          aria-label="특이사항 확인 문구 입력"
          placeholder="확인했습니다 입력"
          className="w-full rounded-lg border border-gray-200 bg-gray-50/70 px-3 py-2.5 text-sm shadow-sm outline-none placeholder:text-gray-500 focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
        />
      </div>}

      <div className="flex justify-end gap-2 border-t border-gray-200 pt-4">
        <Button type="button" size="sm" variant="gray" onClick={onCancel}>취소</Button>
        <Button type="button" size="sm" onClick={onConfirm} disabled={!checked || (hasNote && noteConfirmation.trim() !== "확인했습니다")}>추가 폼으로 이동</Button>
      </div>
    </div>
  );
};
