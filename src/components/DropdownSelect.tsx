import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search } from 'lucide-react';

export interface DropdownOption {
  value: string;
  label: string;
  disabled?: boolean;
  searchText?: string;
}

interface DropdownSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: DropdownOption[];
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  menuClassName?: string;
  ariaLabel?: string;
  id?: string;
  name?: string;
  required?: boolean;
  searchable?: boolean;
  searchPlaceholder?: string;
}

/**
 * Custom portal-based dropdown select.
 * Renders its popup directly in document.body with fixed positioning so it
 * works reliably inside iframes, PWAs, overflow-hidden modals, and scroll tables
 * where native OS <select> menus can fail to open or get clipped.
 */
export function DropdownSelect({
  value,
  onChange,
  options,
  placeholder = 'Select…',
  disabled = false,
  className = '',
  menuClassName = '',
  ariaLabel,
  id,
  name,
  required,
  searchable = false,
  searchPlaceholder = 'Search…',
}: DropdownSelectProps) {
  const [open, setOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
    openUpward: boolean;
  } | null>(null);
  const [highlightedIdx, setHighlightedIdx] = useState<number>(-1);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const selectedOption = options.find((opt) => opt.value === value);

  const filteredOptions = useMemo(() => {
    if (!searchable) return options;
    const raw = searchQuery.trim().toLowerCase();
    if (!raw) return options;
    const tokens = raw.split(/\s+/).filter(Boolean);
    return options.filter((opt) => {
      if (opt.value === '') return false;
      const hay = `${opt.label} ${opt.searchText || ''} ${opt.value}`.toLowerCase();
      return tokens.every((tok) => hay.includes(tok));
    });
  }, [options, searchable, searchQuery]);

  const updatePosition = () => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const searchBarExtra = searchable ? 44 : 0;
    const desiredHeight = Math.min(320, Math.max(filteredOptions.length * 36 + 12 + searchBarExtra, 88));
    const openUpward = spaceBelow < Math.min(desiredHeight, 180) && spaceAbove > spaceBelow;
    const maxHeight = Math.max(140, Math.min(320, openUpward ? spaceAbove : spaceBelow));
    const width = Math.max(rect.width, searchable ? 280 : 140);
    const maxLeft = Math.max(8, window.innerWidth - width - 8);
    const left = Math.min(Math.max(8, rect.left), maxLeft);
    const top = openUpward
      ? Math.max(8, rect.top - Math.min(desiredHeight, maxHeight) - 4)
      : rect.bottom + 4;

    setCoords({ top, left, width, maxHeight, openUpward });
  };

  useLayoutEffect(() => {
    if (!open) {
      setSearchQuery('');
      return;
    }
    updatePosition();
    const currentIdx = filteredOptions.findIndex((opt) => opt.value === value);
    setHighlightedIdx(currentIdx >= 0 ? currentIdx : 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, filteredOptions.length, value]);

  useEffect(() => {
    if (open && searchable) {
      const t = window.setTimeout(() => {
        searchInputRef.current?.focus();
      }, 0);
      return () => window.clearTimeout(t);
    }
  }, [open, searchable]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };

    const handleScrollOrResize = (e: Event) => {
      // Allow scrolling inside the dropdown menu itself without closing
      if (e.target && menuRef.current?.contains(e.target as Node)) {
        return;
      }
      updatePosition();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const inSearchInput = e.target === searchInputRef.current;
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setHighlightedIdx((prev) => {
          if (filteredOptions.length === 0) return -1;
          return prev < filteredOptions.length - 1 ? prev + 1 : 0;
        });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setHighlightedIdx((prev) => {
          if (filteredOptions.length === 0) return -1;
          return prev > 0 ? prev - 1 : filteredOptions.length - 1;
        });
      } else if (e.key === 'Enter' || (!inSearchInput && e.key === ' ')) {
        if (highlightedIdx >= 0 && highlightedIdx < filteredOptions.length) {
          const opt = filteredOptions[highlightedIdx];
          if (opt && !opt.disabled) {
            e.preventDefault();
            onChange(opt.value);
            setOpen(false);
            triggerRef.current?.focus();
          }
        }
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      document.removeEventListener('keydown', handleKeyDown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, filteredOptions, highlightedIdx, onChange]);

  const handleSelect = (opt: DropdownOption) => {
    if (opt.disabled) return;
    onChange(opt.value);
    setOpen(false);
    triggerRef.current?.focus();
  };

  return (
    <>
      {name && (
        <input
          type="hidden"
          name={name}
          value={value}
          required={required}
        />
      )}
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => {
          if (!disabled) setOpen((prev) => !prev);
        }}
        className={`flex items-center justify-between gap-2 text-left bg-white border border-slate-300 rounded-md focus:outline-none focus:border-teal-700 focus:ring-1 focus:ring-teal-700/20 disabled:opacity-60 disabled:bg-slate-50 disabled:cursor-not-allowed cursor-pointer transition-colors ${className}`}
      >
        <span className={`truncate ${!selectedOption ? 'text-slate-400' : ''}`}>
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-slate-500 shrink-0 transition-transform ${
            open ? 'rotate-180 text-teal-700' : ''
          }`}
        />
      </button>

      {open &&
        coords &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            aria-label={ariaLabel}
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              width: coords.width,
              maxHeight: coords.maxHeight,
              zIndex: 9999,
            }}
            className={`flex flex-col overflow-hidden rounded-md bg-white border border-slate-200 shadow-xl ${menuClassName}`}
          >
            {searchable && (
              <div className="p-2 border-b border-slate-100 bg-slate-50/70 shrink-0">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setHighlightedIdx(0);
                    }}
                    placeholder={searchPlaceholder}
                    className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:border-teal-700 focus:ring-1 focus:ring-teal-700/20"
                  />
                </div>
              </div>
            )}
            <div className="overflow-y-auto py-1 flex-1">
              {filteredOptions.length === 0 ? (
                <div className="px-3 py-2 text-xs text-slate-500">
                  {searchable && searchQuery.trim()
                    ? `No matches for "${searchQuery.trim()}"`
                    : 'No options'}
                </div>
              ) : (
                filteredOptions.map((opt, idx) => {
                  const isSelected = opt.value === value;
                  const isHighlighted = idx === highlightedIdx;
                  return (
                    <button
                      key={`${opt.value}-${idx}`}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      disabled={opt.disabled}
                      onMouseEnter={() => setHighlightedIdx(idx)}
                      onClick={() => handleSelect(opt)}
                      className={`w-full px-3 py-2 text-xs text-left flex items-center justify-between gap-2 cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                        isSelected
                          ? 'bg-teal-50 text-teal-900 font-semibold'
                          : isHighlighted
                          ? 'bg-slate-100 text-slate-900'
                          : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span className="truncate">{opt.label}</span>
                      {isSelected && (
                        <Check className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
