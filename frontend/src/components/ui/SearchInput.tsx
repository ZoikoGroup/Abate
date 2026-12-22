// frontend/src/components/ui/SearchInput.tsx
import React from "react";
import { SearchIcon, XIcon } from "./Icons";

export interface SearchInputProps {
  id?: string;
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  ariaLabel: string;
  onFocus?: () => void;
  onBlur?: () => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  className?: string;
}

export function SearchInput({
  id,
  value,
  onChange,
  placeholder = "Search...",
  ariaLabel,
  onFocus,
  onBlur,
  onKeyDown,
  className
}: SearchInputProps) {
  return (
    <div className={`ds-search-wrap${className ? ` ${className}` : ""}`}>
      <span className="ds-search-icon" aria-hidden="true">
        <SearchIcon size={15} />
      </span>
      <input
        id={id}
        type="search"
        className="ds-search-input"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel}
        onFocus={onFocus}
        onBlur={onBlur}
        onKeyDown={onKeyDown}
        autoComplete="off"
      />
      {value && (
        <button
          type="button"
          className="ds-search-clear"
          aria-label="Clear search"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onChange("")}
        >
          <XIcon size={14} />
        </button>
      )}
    </div>
  );
}
