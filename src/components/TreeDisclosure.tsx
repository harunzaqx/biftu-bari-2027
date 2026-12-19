import React from 'react';
import {ChevronRight} from 'lucide-react';

interface TreeDisclosureProps {
  id: string;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  isOpen: boolean;
  onToggle: () => void;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  headerClassName?: string;
  active?: boolean;
  compact?: boolean;
}

/**
 * Shared accessible collapsible disclosure primitive.
 * - min-height: 44px touch target
 * - zero nested buttons: toggle button and sibling action buttons live inside a flex row
 * - GPU-composited ChevronRight rotation (90deg) + CSS Grid 0fr -> 1fr accordion
 */
export const TreeDisclosure: React.FC<TreeDisclosureProps> = ({
  id,
  title,
  subtitle,
  icon,
  isOpen,
  onToggle,
  actions,
  children,
  className = '',
  headerClassName = '',
  active = false,
  compact = false,
}) => {
  const panelId = `${id}-panel`;
  return (
    <div
      data-disclosure-id={id}
      className={`rounded-xl transition-colors ${className}`}
    >
      <div
        className={`flex items-center justify-between gap-1 rounded-xl transition-colors ${
          active ? 'font-semibold' : ''
        } ${headerClassName}`}
        style={
          active
            ? {
                backgroundColor: 'var(--brand-soft)',
                color: 'var(--brand-primary)',
              }
            : undefined
        }
      >
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={isOpen}
          aria-controls={panelId}
          className={`flex-1 min-w-0 flex items-center gap-2.5 text-left rounded-xl ${
            compact ? 'min-h-[44px] px-2.5 py-2' : 'min-h-[44px] px-3.5 py-2.5'
          } transition-colors hover:bg-[var(--brand-soft)]`}
        >
          <ChevronRight
            className={`w-4 h-4 shrink-0 transition-transform duration-200 ${
              isOpen ? 'rotate-90' : 'rotate-0'
            }`}
            style={{color: 'var(--text-secondary)'}}
            aria-hidden="true"
          />
          {icon && <span className="shrink-0">{icon}</span>}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm">{title}</span>
            {subtitle && (
              <span
                className="block truncate text-xs font-normal"
                style={{color: 'var(--text-muted)'}}
              >
                {subtitle}
              </span>
            )}
          </span>
        </button>

        {actions && (
          <div
            className="flex items-center gap-1 pr-2 shrink-0"
            onClick={(e) => e.stopPropagation()}
          >
            {actions}
          </div>
        )}
      </div>

      <div
        id={panelId}
        className="tree-disclosure-panel"
        data-open={isOpen ? 'true' : 'false'}
        aria-hidden={!isOpen}
      >
        <div className="tree-disclosure-inner">
          <div className={compact ? 'pt-1 pl-3' : 'pt-2 px-1 pb-1'}>
            {children}
          </div>
        </div>
      </div>
    </div>
  );
};
