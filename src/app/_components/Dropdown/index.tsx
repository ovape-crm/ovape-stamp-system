'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useId,
  useRef,
  useState,
  Children,
  cloneElement,
  isValidElement,
} from 'react';
import { createPortal } from 'react-dom';

export type DropdownOption = {
  label: string;
  value: string | number;
};

interface DropdownContextType {
  isOpen: boolean;
  toggleDropdown: () => void;
  closeDropdown: () => void;
  selectedOption: DropdownOption | null;
  handleSelect: (option: DropdownOption) => void;
  focusedIndex: number | null;
  setFocusedIndex: (index: number | null) => void;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  contentRef: React.RefObject<HTMLDivElement | null>;
  itemCount: number;
  setItemCount: (count: number) => void;
  disabled: boolean;
  controlledValue?: string | number;
  controlledValues?: Array<string | number>;
  multiple: boolean;
  listboxId: string;
}

const DropdownContext = createContext<DropdownContextType | null>(null);

interface DropdownProviderProps {
  children: React.ReactNode;
  disabled?: boolean;
  controlledValue?: string | number;
  controlledValues?: Array<string | number>;
  multiple?: boolean;
  searchable?: boolean;
}

const DropdownProvider = ({
  children,
  disabled = false,
  controlledValue,
  controlledValues,
  multiple = false,
  searchable = false,
}: DropdownProviderProps) => {
  const [isOpen, setIsOpen] = useState(false);
  const listboxId = useId();
  const [selectedOption, setSelectedOption] = useState<DropdownOption | null>(
    null
  );

  // 외부 controlledValue가 변경되면 내부 selectedOption을 초기화
  useEffect(() => {
    if (!multiple && controlledValue !== undefined) {
      if (selectedOption && selectedOption.value !== controlledValue) {
        setSelectedOption(null);
      }
    }
  }, [controlledValue, multiple]); // eslint-disable-line react-hooks/exhaustive-deps
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null);
  const [itemCount, setItemCount] = useState(0);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);

  const closeDropdown = useCallback(() => {
    setIsOpen(false);
    setFocusedIndex(null);
  }, []);

  const toggleDropdown = useCallback(() => {
    if (disabled) return;
    if (isOpen) {
      closeDropdown();
    } else {
      setIsOpen(true);
      setFocusedIndex(searchable ? null : 0);
    }
  }, [isOpen, closeDropdown, disabled, searchable]);

  const handleSelect = useCallback(
    (option: DropdownOption) => {
      if (multiple) return;
      setSelectedOption(option);
      closeDropdown();
      setTimeout(() => {
        triggerRef.current?.focus();
      }, 0);
    },
    [closeDropdown, multiple]
  );

  // 외부 클릭 감지 (Portal로 렌더링된 content도 고려)
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      const isInsideDropdown =
        dropdownRef.current?.contains(target) ||
        contentRef.current?.contains(target);

      if (!isInsideDropdown) {
        closeDropdown();
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [closeDropdown]);

  // ESC 키 처리
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && isOpen) {
        closeDropdown();
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, closeDropdown]);

  // Arrow 키 네비게이션
  useEffect(() => {
    if (!isOpen || itemCount === 0) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (target.getAttribute('role') !== 'option') return;

      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setFocusedIndex((prev) => {
          if (prev === null) return 0;
          return prev < itemCount - 1 ? prev + 1 : 0;
        });
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        setFocusedIndex((prev) => {
          if (prev === null) return itemCount - 1;
          return prev > 0 ? prev - 1 : itemCount - 1;
        });
      } else if (event.key === 'Home') {
        event.preventDefault();
        setFocusedIndex(0);
      } else if (event.key === 'End') {
        event.preventDefault();
        setFocusedIndex(itemCount - 1);
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, itemCount]);

  const value = useMemo(
    () => ({
      isOpen,
      toggleDropdown,
      closeDropdown,
      selectedOption,
      handleSelect,
      focusedIndex,
      setFocusedIndex,
      triggerRef,
      contentRef,
      itemCount,
      setItemCount,
      disabled,
      controlledValue,
      controlledValues,
      multiple,
      listboxId,
    }),
    [
      isOpen,
      toggleDropdown,
      closeDropdown,
      selectedOption,
      handleSelect,
      focusedIndex,
      itemCount,
      disabled,
      controlledValue,
      controlledValues,
      multiple,
      listboxId,
    ]
  );

  return (
    <DropdownContext.Provider value={value}>
      <div ref={dropdownRef} className="relative">
        {children}
      </div>
    </DropdownContext.Provider>
  );
};

export const useDropdown = () => {
  const context = useContext(DropdownContext);
  if (!context)
    throw new Error('useDropdown must be used within a DropdownProvider');
  return context;
};

const DropdownTrigger = ({
  children,
  compact = false,
  neutral = false,
  className = '',
}: {
  children: React.ReactNode;
  compact?: boolean;
  neutral?: boolean;
  className?: string;
}) => {
  const {
    toggleDropdown,
    isOpen,
    selectedOption,
    triggerRef,
    setFocusedIndex,
    itemCount,
    disabled,
    multiple,
  } = useDropdown();

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggleDropdown();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!isOpen) {
        toggleDropdown();
      } else {
        setFocusedIndex(0);
      }
    } else if (e.key === 'ArrowUp' && isOpen) {
      e.preventDefault();
      setFocusedIndex(itemCount > 0 ? itemCount - 1 : 0);
    }
  };

  return (
    <button
      ref={triggerRef}
      type="button"
      onClick={disabled ? undefined : toggleDropdown}
      onKeyDown={handleKeyDown}
      disabled={disabled}
      className={`flex w-full items-center justify-between gap-2 rounded-lg border text-left shadow-sm outline-none transition-colors focus:ring-2 ${
        compact
          ? 'h-11 border-gray-300 bg-white px-2.5 text-xs font-semibold text-gray-700'
          : neutral
            ? 'border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 focus:border-gray-400 focus:ring-gray-200 sm:px-6 sm:py-2 sm:text-base'
          : 'border-brand-200 bg-white/70 px-3 py-1.5 text-xs font-medium text-brand-700 focus:ring-offset-2 sm:px-6 sm:py-2 sm:text-base'
      } ${
        disabled
          ? 'opacity-50 cursor-not-allowed'
          : compact
            ? 'cursor-pointer hover:border-brand-300 hover:bg-gray-50'
            : neutral
              ? 'cursor-pointer hover:border-gray-400 hover:bg-gray-50'
            : 'cursor-pointer hover:bg-brand-50 hover:border-brand-300'
      } ${className}`}
      aria-expanded={isOpen}
      aria-haspopup="listbox"
      aria-label="Select an option"
      aria-disabled={disabled}
    >
      <span className="truncate">
        {!multiple && selectedOption ? selectedOption.label : children}
      </span>
      <svg
        className={`w-4 h-4 transition-transform flex-shrink-0 ${
          isOpen ? 'rotate-180' : ''
        }`}
        fill="none"
        stroke="currentColor"
        viewBox="0 0 24 24"
        aria-hidden="true"
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2}
          d="M19 9l-7 7-7-7"
        />
      </svg>
    </button>
  );
};

const DropdownContent = ({
  children,
  compact = false,
  neutral = false,
  maxHeightClass = "max-h-[300px]",
  flush = false,
  emptyLabel,
}: {
  children: React.ReactNode;
  compact?: boolean;
  neutral?: boolean;
  maxHeightClass?: string;
  flush?: boolean;
  emptyLabel?: string;
}) => {
  const { isOpen, setItemCount, triggerRef, contentRef, multiple, listboxId } = useDropdown();
  const [position, setPosition] = useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);

  // 아이템 개수 추적
  useEffect(() => {
    const items = Children.toArray(children).filter(
      (child) => isValidElement(child) && child.type === DropdownItem
    );
    setItemCount(items.length);
  }, [children, setItemCount]);

  // 자동으로 index를 주입
  const itemsWithIndex = useMemo(() => {
    const items = Children.toArray(children).filter(
      (child) => isValidElement(child) && child.type === DropdownItem
    );
    return Children.map(items, (child, index) => {
      if (isValidElement(child)) {
        return cloneElement(child, {
          ...(child.props as Record<string, unknown>),
          index,
        } as React.ComponentProps<typeof DropdownItem>);
      }
      return child;
    });
  }, [children]);

  // trigger 위치 계산 (Portal 사용)
  useEffect(() => {
    if (!isOpen || !triggerRef.current) {
      setPosition(null);
      return;
    }

    const updatePosition = () => {
      if (triggerRef.current) {
        const rect = triggerRef.current.getBoundingClientRect();
        setPosition({
          top: rect.bottom + 8,
          left: rect.left,
          width: rect.width,
        });
      }
    };

    updatePosition();
    window.addEventListener('scroll', updatePosition, true);
    window.addEventListener('resize', updatePosition);

    return () => {
      window.removeEventListener('scroll', updatePosition, true);
      window.removeEventListener('resize', updatePosition);
    };
  }, [isOpen, triggerRef]);

  if (!isOpen) return null;
  if (!position) return null;

  const content = (
    <div
      ref={contentRef}
      className={`fixed z-[4200] overflow-hidden rounded-lg border bg-white opacity-100 shadow-lg transition-all duration-200 translate-y-0 ${
        compact || neutral ? "border-gray-300" : "border-brand-200"
      }`}
      style={{
        top: `${position.top}px`,
        left: `${position.left}px`,
        width: `${position.width}px`,
      }}
      role="listbox"
      id={listboxId}
      aria-multiselectable={multiple || undefined}
    >
      <div
        className={`${flush ? "py-0" : compact ? "py-0.5" : "py-1"} ${maxHeightClass} overflow-y-auto overscroll-contain`}
      >
        {itemsWithIndex}
        {itemsWithIndex?.length === 0 && emptyLabel && (
          <p className="px-4 py-2 text-sm text-gray-500" role="status">{emptyLabel}</p>
        )}
      </div>
    </div>
  );

  if (typeof window === 'undefined') return null;
  return createPortal(content, document.body);
};

const DropdownSearchTrigger = ({
  displayValue,
  searchValue,
  onSearchChange,
  label,
}: {
  displayValue: string;
  searchValue: string;
  onSearchChange: (value: string) => void;
  label: string;
}) => {
  const { isOpen, toggleDropdown, triggerRef, setFocusedIndex, disabled, listboxId } = useDropdown();
  const open = () => {
    if (!isOpen && !disabled) {
      onSearchChange('');
      toggleDropdown();
    }
  };
  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={`${label} 목록 열기`}
        aria-expanded={isOpen}
        aria-haspopup="listbox"
        onClick={() => { if (!isOpen) onSearchChange(''); toggleDropdown(); }}
        className="flex w-full items-center justify-end rounded-lg border border-brand-200 bg-white/70 px-3 py-1.5 text-xs font-medium text-brand-700 shadow-sm outline-none transition-colors hover:border-brand-300 hover:bg-brand-50 focus:ring-2 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 sm:px-6 sm:py-2 sm:text-base"
      >
        <svg className={`h-4 w-4 shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
      </button>
      <input
        role="combobox"
        aria-label={`${label} 검색`}
        aria-expanded={isOpen}
        aria-autocomplete="list"
        aria-controls={listboxId}
        autoComplete="off"
        disabled={disabled}
        value={isOpen ? searchValue : displayValue}
        placeholder="품목 종류 검색"
        onFocus={open}
        onChange={(event) => { if (!isOpen) toggleDropdown(); onSearchChange(event.target.value); }}
        onKeyDown={(event) => { if (event.key === 'ArrowDown' && isOpen) { event.preventDefault(); setFocusedIndex(0); } }}
        className="absolute inset-y-0 left-0 w-[calc(100%-3rem)] rounded-l-lg bg-transparent px-3 text-xs font-medium text-brand-700 outline-none placeholder:text-gray-400 disabled:cursor-not-allowed sm:px-6 sm:text-base"
      />
    </div>
  );
};

const DropdownItem = ({
  option,
  onSelect,
  index = -1,
  compact = false,
  neutral = false,
  showCheck = true,
  actionOnly = false,
  className = '',
  children,
}: {
  option: DropdownOption;
  onSelect?: (option: DropdownOption) => void;
  index?: number;
  compact?: boolean;
  neutral?: boolean;
  showCheck?: boolean;
  actionOnly?: boolean;
  className?: string;
  children?: React.ReactNode;
}) => {
  const {
    handleSelect,
    closeDropdown,
    selectedOption,
    focusedIndex,
    setFocusedIndex,
    isOpen,
    controlledValue,
    controlledValues,
    multiple,
  } = useDropdown();
  const itemRef = useRef<HTMLDivElement>(null);

  const selectedValue = selectedOption?.value ?? controlledValue;
  const isSelected = multiple
    ? controlledValues?.includes(option.value) ?? false
    : selectedValue === option.value;
  const isFocused = index >= 0 && focusedIndex === index;

  // 포커스된 아이템으로 스크롤
  useEffect(() => {
    if (isFocused && isOpen && itemRef.current) {
      itemRef.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      itemRef.current.focus();
    }
  }, [isFocused, isOpen]);

  // 메뉴를 열면 현재 선택값이 긴 목록 안에서도 바로 보이도록 맞춥니다.
  useEffect(() => {
    if (isSelected && isOpen && itemRef.current) {
      itemRef.current.scrollIntoView({ block: 'center', behavior: 'auto' });
    }
  }, [isOpen, isSelected]);

  const handleClick = () => {
    if (actionOnly) {
      closeDropdown();
    } else {
      handleSelect(option);
    }
    onSelect?.(option);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handleClick();
    }
  };

  return (
    <div
      ref={itemRef}
      role="option"
      tabIndex={isFocused ? 0 : -1}
      aria-selected={isSelected}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      onMouseEnter={() => setFocusedIndex(index)}
      aria-label={children ? option.label : undefined}
      className={`${
        compact
          ? "px-2.5 py-1.5 text-xs text-gray-700 focus:bg-gray-100"
          : neutral
            ? "px-4 py-1.5 text-sm text-gray-700 focus:bg-gray-100 focus:ring-2 focus:ring-gray-300 focus:ring-inset sm:px-6 sm:py-2 sm:text-base"
          : "px-4 py-1.5 text-sm text-brand-700 focus:bg-brand-100 focus:ring-2 focus:ring-brand-500 focus:ring-inset sm:px-6 sm:py-2 sm:text-base"
      } cursor-pointer outline-none transition-colors ${
        isSelected
          ? compact
            ? "bg-gray-100 font-semibold text-brand-700"
            : neutral
              ? "bg-gray-100 font-medium text-gray-900"
            : "bg-brand-50 font-medium text-brand-900"
          : compact
            ? "hover:bg-gray-50"
            : neutral
              ? "hover:bg-gray-50"
            : "hover:bg-brand-50"
      } ${
        isFocused && !isSelected
          ? compact
            ? "bg-gray-100"
            : neutral
              ? "bg-gray-100"
            : "bg-brand-100"
          : ""
      } ${className}`}
    >
      <div className="flex items-center justify-between">
        <span>{children ?? option.label}</span>
        {showCheck && isSelected && (
          <svg
            className={`${compact ? "h-3.5 w-3.5" : "h-5 w-5"} flex-shrink-0 ${neutral ? "text-gray-600" : "text-brand-600"}`}
            fill="currentColor"
            viewBox="0 0 20 20"
            aria-hidden="true"
          >
            <path
              fillRule="evenodd"
              d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
              clipRule="evenodd"
            />
          </svg>
        )}
      </div>
    </div>
  );
};

DropdownProvider.Trigger = DropdownTrigger;
DropdownProvider.SearchTrigger = DropdownSearchTrigger;
DropdownProvider.Content = DropdownContent;
DropdownProvider.Item = DropdownItem;

export { DropdownProvider as Dropdown };
