import type { ReactNode } from "react";

export interface PageHeaderTab<T extends string = string> {
  id: T;
  label: string;
}

export interface PageHeaderTabs<T extends string = string> {
  items: readonly PageHeaderTab<T>[];
  activeTab: T;
  onTabChange: (tab: T) => void;
  ariaLabel: string;
}

export interface PageHeaderProps<T extends string = string> {
  title: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
  tabs?: PageHeaderTabs<T>;
  className?: string;
}

export function PageHeader<T extends string = string>({
  title,
  subtitle,
  action,
  tabs,
  className = "",
}: PageHeaderProps<T>) {
  return (
    <div className={`space-y-4 shrink-0 ${className}`.trim()}>
      <div className="flex flex-wrap items-center justify-between gap-4 min-h-[3.5rem]">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-[-0.025em] text-[var(--text-primary)]">
            {title}
          </h1>
          {subtitle != null && (
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              {subtitle}
            </p>
          )}
        </div>
        {action}
      </div>

      {tabs && (
        <div
          className="flex flex-wrap items-end gap-x-6 gap-y-1 border-b border-[var(--border-hairline)] min-h-[2.75rem]"
          role="tablist"
          aria-label={tabs.ariaLabel}
        >
          {tabs.items.map((tab) => {
            const aktiv = tabs.activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={aktiv}
                onClick={() => tabs.onTabChange(tab.id)}
                className={`-mb-px border-b-2 pb-2.5 text-sm font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  aktiv
                    ? "border-[var(--accent)] text-[var(--accent-text)]"
                    : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
