"use client";

import { useEffect, useRef, useState } from "react";
import Button from "@/app/_components/Button";

type TabOption = { value: string; label: string };

export default function ManagedTabs({ tabs, active, onSelect, orderKey, hiddenKey, canManage, ariaLabel }: {
  tabs: readonly TabOption[]; active: string; onSelect: (value: string) => void;
  orderKey: string; hiddenKey: string; canManage: boolean; ariaLabel: string;
}) {
  const [order, setOrder] = useState<string[]>(() => tabs.map((tab) => tab.value));
  const [hidden, setHidden] = useState<string[]>([]);
  const [editing, setEditing] = useState(false);
  const [snapshot, setSnapshot] = useState<{ order: string[]; hidden: string[] } | null>(null);
  const values = tabs.map((tab) => tab.value);
  const signature = values.join("|");
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  useEffect(() => {
    const allowed = signature.split("|");
    const read = (key: string): string[] => { try { const value: unknown = JSON.parse(localStorage.getItem(key) ?? "[]"); return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : []; } catch { return []; } };
    const saved = read(orderKey).filter((value) => allowed.includes(value));
    const nextOrder = [...new Set([...saved, ...allowed])];
    const savedHidden = read(hiddenKey).filter((value) => allowed.includes(value));
    const nextHidden = nextOrder.every((value) => savedHidden.includes(value)) ? [] : savedHidden;
    setOrder(nextOrder);
    setHidden(nextHidden);
    setEditing(false);
  }, [signature, orderKey, hiddenKey]);
  useEffect(() => {
    if (editing || !hidden.includes(active)) return;
    const next = order.find((value) => !hidden.includes(value));
    if (next) onSelectRef.current(next);
  }, [active, editing, hidden, order]);
  const cancel = () => { if (snapshot) { setOrder(snapshot.order); setHidden(snapshot.hidden); } setSnapshot(null); setEditing(false); };
  const save = () => {
    let existing: string[] = [];
    try { const value: unknown = JSON.parse(localStorage.getItem(orderKey) ?? "[]"); if (Array.isArray(value)) existing = value.filter((entry): entry is string => typeof entry === "string"); } catch { /* use current order */ }
    let index = 0;
    const merged = existing.map((value) => values.includes(value) ? order[index++] : value);
    localStorage.setItem(orderKey, JSON.stringify([...merged, ...order.slice(index)]));
    let existingHidden: string[] = [];
    try { const value: unknown = JSON.parse(localStorage.getItem(hiddenKey) ?? "[]"); if (Array.isArray(value)) existingHidden = value.filter((entry): entry is string => typeof entry === "string"); } catch { /* use current selection */ }
    localStorage.setItem(hiddenKey, JSON.stringify([...existingHidden.filter((value) => !values.includes(value)), ...hidden]));
    setSnapshot(null); setEditing(false);
    if (hidden.includes(active)) { const next = order.find((value) => !hidden.includes(value)); if (next) onSelect(next); }
  };
  return <>
    <div className="flex items-end justify-between border-b border-gray-200">
      <div className="flex min-w-0 overflow-x-auto" role="tablist" aria-label={ariaLabel}>
        {order.filter((value) => editing || !hidden.includes(value)).map((value) => {
          const index = order.indexOf(value); const label = tabs.find((tab) => tab.value === value)?.label ?? value;
          const move = (direction: number) => setOrder((current) => { const next = [...current]; const target = index + direction; if (target < 0 || target >= next.length) return current; [next[index], next[target]] = [next[target], next[index]]; return next; });
          return <div key={value} className="flex shrink-0 items-center">
            {editing && <button type="button" aria-label={`${label} 왼쪽으로 이동`} disabled={index === 0} onClick={() => move(-1)} className="h-7 w-6 text-xs text-gray-400 hover:text-brand-600 disabled:opacity-20">‹</button>}
            <button type="button" role="tab" aria-selected={active === value} onClick={() => onSelect(value)} className={`border-b-2 px-4 py-3 text-sm font-semibold transition-colors ${active === value ? "border-brand-500 text-brand-700" : "border-transparent text-gray-500 hover:border-gray-300 hover:text-gray-700"}`}>{label}</button>
            {editing && <button type="button" aria-label={`${label} 오른쪽으로 이동`} disabled={index === order.length - 1} onClick={() => move(1)} className="h-7 w-6 text-xs text-gray-400 hover:text-brand-600 disabled:opacity-20">›</button>}
          </div>;
        })}
      </div>
      {canManage && <button type="button" onClick={() => { if (!editing) { setSnapshot({ order: [...order], hidden: [...hidden] }); setEditing(true); } }} aria-label="탭 순서 변경" title="탭 순서 변경" className={`mb-2 ml-3 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border bg-white transition ${editing ? "border-brand-300 text-brand-700 shadow-sm" : "border-gray-200 text-gray-500 hover:bg-gray-50 hover:text-brand-700"}`}><svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M12 15.25A3.25 3.25 0 1 0 12 8.75a3.25 3.25 0 0 0 0 6.5Zm7.25-3.25c0-.48-.05-.95-.14-1.4l2.02-1.57-2-3.46-2.48 1a7.4 7.4 0 0 0-2.42-1.4L13.88 2.5h-4l-.35 2.67a7.4 7.4 0 0 0-2.42 1.4l-2.48-1-2 3.46 2.02 1.57a7.18 7.18 0 0 0 0 2.8l-2.02 1.57 2 3.46 2.48-1a7.4 7.4 0 0 0 2.42 1.4l.35 2.67h4l.35-2.67a7.4 7.4 0 0 0 2.42-1.4l2.48 1 2-3.46-2.02-1.57c.09-.45.14-.92.14-1.4Z" /></svg></button>}
    </div>
    {editing && <div className="flex w-full flex-wrap items-center gap-2 rounded-xl border border-gray-200 bg-gray-50/95 p-3 text-xs text-gray-700 shadow-sm"><span className="mr-1 font-semibold">탭 표시</span>{order.map((value) => <button key={value} type="button" onClick={() => setHidden((current) => current.includes(value) ? current.filter((item) => item !== value) : [...current, value])} className={`rounded-lg border px-2.5 py-1.5 font-semibold ${hidden.includes(value) ? "border-gray-200 bg-white text-gray-400" : "border-brand-200 bg-brand-50 text-brand-700"}`}>{hidden.includes(value) ? "숨김" : "표시"} · {tabs.find((tab) => tab.value === value)?.label}</button>)}<div className="ml-auto flex gap-2"><Button type="button" size="sm" variant="gray" onClick={cancel}>취소</Button><Button type="button" size="sm" disabled={order.every((value) => hidden.includes(value))} onClick={save}>저장</Button></div></div>}
  </>;
}
