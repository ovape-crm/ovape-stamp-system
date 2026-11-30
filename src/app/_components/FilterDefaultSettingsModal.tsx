"use client";

import { useState } from "react";
import Button from "@/app/_components/Button";

type Option<T extends string> = { value: T; label: string };

type Props<T extends string> = {
  title: string;
  description: string;
  options: readonly Option<T>[];
  initialValue: T;
  onClose: () => void;
  onSave: (value: T) => Promise<void>;
};

export default function FilterDefaultSettingsModal<T extends string>({ title, description, options, initialValue, onClose, onSave }: Props<T>) {
  const [value, setValue] = useState(initialValue);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try { await onSave(value); } finally { setSaving(false); }
  };
  return <div className="fixed inset-0 z-[90] flex items-center justify-center bg-gray-950/55 p-4 backdrop-blur-sm" onPointerDown={(event) => { if (event.target === event.currentTarget && !saving) onClose(); }}><section className="w-full max-w-md overflow-hidden rounded-3xl border border-white/60 bg-white shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="filter-default-setting-title"><header className="border-b border-gray-100 bg-white px-6 py-5"><div className="flex items-center justify-between gap-4"><div><h2 id="filter-default-setting-title" className="text-lg font-semibold text-gray-900">{title}</h2><p className="mt-1 text-xs text-gray-500">{description}</p></div><button type="button" onClick={onClose} disabled={saving} aria-label="닫기" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xl text-gray-400 transition hover:bg-gray-100 hover:text-gray-700 disabled:cursor-not-allowed disabled:opacity-50">×</button></div></header><div className="p-5 sm:p-6"><div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${Math.min(options.length, 3)}, minmax(0, 1fr))` }}>{options.map((option) => <button key={option.value} type="button" aria-pressed={value === option.value} onClick={() => setValue(option.value)} className={`min-h-11 cursor-pointer rounded-lg border text-sm font-semibold transition ${value === option.value ? "border-brand-500 bg-brand-50 text-brand-700" : "border-gray-200 bg-white text-gray-600 hover:border-brand-300"}`}>{option.label}</button>)}</div></div><footer className="flex justify-end gap-2 border-t border-gray-100 bg-gray-50 px-5 py-4 sm:px-6"><Button size="sm" variant="gray" onClick={onClose} disabled={saving}>취소</Button><Button size="sm" onClick={() => void save()} disabled={saving}>{saving ? "저장 중..." : "기본값 저장"}</Button></footer></section></div>;
}
