'use client';

import toast from 'react-hot-toast';
import FilterDefaultSettingsModal from '@/app/_components/FilterDefaultSettingsModal';
import {
  type ProductSearchFilterSettings,
  type ProductSearchUsageFilter,
  saveProductSearchFilterSettings,
} from '@/app/_domains/_item/_services/productSearchFilterSettingService';

type Props = { kind: 'usage' | 'soldOut'; initialSettings: ProductSearchFilterSettings; onClose: () => void; onSaved: (settings: Partial<ProductSearchFilterSettings>) => void };

const usageOptions: Array<{ value: ProductSearchUsageFilter; label: string }> = [
  { value: 'all', label: '전체' },
  { value: 'used', label: '사용' },
  { value: 'unused', label: '미사용' },
];

export default function ProductSearchFilterSettingsModal({ kind, initialSettings, onClose, onSaved }: Props) {
  const isUsage = kind === 'usage';
  const options = isUsage ? usageOptions : [{ value: 'hidden', label: '미표시' }, { value: 'shown', label: '표시' }] as const;
  const initialValue = isUsage ? initialSettings.usageFilter : initialSettings.showSoldOut ? 'shown' : 'hidden';
  return <FilterDefaultSettingsModal title={`${isUsage ? '사용 구분' : '품절 상품'} 기본값`} description="모든 사용자의 상품 검색 첫 화면에 적용됩니다." options={options} initialValue={initialValue} onClose={onClose} onSave={async (value) => {
    const settings = isUsage ? { usageFilter: value as ProductSearchUsageFilter } : { showSoldOut: value === 'shown' };
    try {
      await saveProductSearchFilterSettings(settings);
      onSaved(settings);
      toast.success('상품 검색 기본값을 저장했습니다.');
      onClose();
    } catch {
      toast.error('기본값을 저장하지 못했습니다. 설정 SQL 적용 여부를 확인해 주세요.');
    }
  }} />;
}
