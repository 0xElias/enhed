import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ChevronDown } from "lucide-react";
import { useEscapeKey } from "../../lib/useEscapeKey";

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  badge?: string | number;
}

export interface SegmentedControlProps<T extends string> {
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  size?: "sm" | "md";
  className?: string;
}

/**
 * Einheitliche, geschlossene Segment-Leiste zum Umschalten zwischen 2–3 Ansichten oder Filtern.
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  size = "md",
  className = "",
}: SegmentedControlProps<T>) {
  const buttonSizeClass =
    size === "sm"
      ? "px-2.5 py-1 text-xs font-medium"
      : "px-3 py-1.5 text-sm font-medium";

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={`inline-flex flex-wrap items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5 ${className}`.trim()}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={`inline-flex items-center gap-1.5 rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ${buttonSizeClass} ${
              active
                ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            <span>{option.label}</span>
            {option.badge !== undefined && (
              <span
                className={`tabular-nums rounded-full px-1.5 py-0.5 text-[0.6875rem] leading-none ${
                  active
                    ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
                    : "bg-[var(--bg-hover)] text-[var(--text-secondary)]"
                }`}
              >
                {option.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export interface ToggleSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
  size?: "sm" | "md";
  className?: string;
}

/**
 * Einheitlicher Kippschalter (Track + Knopf) für echte Boolean-Zustände mit role="switch".
 */
export function ToggleSwitch({
  checked,
  onChange,
  label,
  description,
  disabled = false,
  size = "md",
  className = "",
}: ToggleSwitchProps) {
  const switchId = useId();
  const labelId = useId();
  const descriptionId = useId();

  const trackDimensions =
    size === "sm" ? "h-[1.125rem] w-[2rem]" : "h-[1.375rem] w-[2.375rem]";
  const knobDimensions =
    size === "sm" ? "h-[0.875rem] w-[0.875rem]" : "h-[1.125rem] w-[1.125rem]";
  const knobTranslate =
    size === "sm"
      ? checked
        ? "translate-x-[0.875rem]"
        : "translate-x-0"
      : checked
        ? "translate-x-[1rem]"
        : "translate-x-0";

  return (
    <div className={`inline-flex items-start gap-2.5 ${className}`.trim()}>
      <button
        id={switchId}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={labelId}
        aria-describedby={description ? descriptionId : undefined}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 inline-flex shrink-0 items-center rounded-full p-[0.125rem] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ${trackDimensions} ${
          checked ? "bg-[var(--accent)]" : "bg-[var(--border-strong)]"
        } ${disabled ? "cursor-not-allowed opacity-55" : "cursor-pointer"}`}
      >
        <span
          aria-hidden="true"
          className={`pointer-events-none inline-block rounded-full bg-white shadow-xs transition-transform duration-150 ${knobDimensions} ${knobTranslate}`}
        />
      </button>

      <label
        htmlFor={switchId}
        id={labelId}
        className={`select-none ${disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"}`}
      >
        <span className="block text-sm font-medium leading-snug text-[var(--text-primary)]">
          {label}
        </span>
        {description && (
          <span
            id={descriptionId}
            className="mt-0.5 block text-xs leading-snug text-[var(--text-secondary)]"
          >
            {description}
          </span>
        )}
      </label>
    </div>
  );
}

export interface ActionDropdownItem {
  id: string;
  label: string;
  description: string;
  icon?: ReactNode;
  disabled?: boolean;
  onSelect: () => void;
}

export interface ActionDropdownProps {
  label: string;
  icon?: ReactNode;
  variant?: "primary" | "secondary";
  disabled?: boolean;
  align?: "left" | "right";
  items: ReadonlyArray<ActionDropdownItem>;
  className?: string;
}

/**
 * Sammel- und Export-Dropdown für Kopfzeilen mit >= 2 verwandten Aktionen und 1-Zeilen-Erklärung.
 */
export function ActionDropdown({
  label,
  icon,
  variant = "secondary",
  disabled = false,
  align = "right",
  items,
  className = "",
}: ActionDropdownProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuId = useId();

  const handleEscape = useCallback(() => {
    setOpen(false);
    triggerRef.current?.focus();
  }, []);

  useEscapeKey(open, handleEscape);

  useEffect(() => {
    if (!open) return;

    function handleMouseDown(e: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    }

    document.addEventListener("mousedown", handleMouseDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
    };
  }, [open]);

  const triggerClass = variant === "primary" ? "btn-primary" : "btn-secondary";
  const alignmentClass = align === "left" ? "left-0" : "right-0";

  return (
    <div
      ref={containerRef}
      className={`relative inline-block ${className}`.trim()}
    >
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((prev) => !prev)}
        className={triggerClass}
      >
        {icon && (
          <span className="shrink-0" aria-hidden="true">
            {icon}
          </span>
        )}
        <span>{label}</span>
        <ChevronDown
          aria-hidden="true"
          className={`h-4 w-4 shrink-0 transition-transform duration-150 ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {open && (
        <div
          id={menuId}
          role="menu"
          className={`surface-panel absolute top-full z-40 mt-1.5 min-w-[18rem] max-w-[24rem] p-1.5 shadow-lg ${alignmentClass}`}
        >
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                if (item.disabled) return;
                setOpen(false);
                item.onSelect();
              }}
              className="flex w-full items-start gap-2.5 rounded-lg px-3 py-2 text-left transition-colors hover:bg-[var(--bg-hover)] focus-visible:bg-[var(--bg-hover)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
            >
              {item.icon && (
                <span
                  aria-hidden="true"
                  className="mt-0.5 shrink-0 text-[var(--text-secondary)]"
                >
                  {item.icon}
                </span>
              )}
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-[var(--text-primary)]">
                  {item.label}
                </span>
                <span className="block text-xs text-[var(--text-secondary)]">
                  {item.description}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
