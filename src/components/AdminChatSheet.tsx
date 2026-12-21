import React from 'react';
import {Sparkles, X} from 'lucide-react';
import {AdminAiStrategyChat} from './AdminAiStrategyChat';

interface AdminChatSheetProps {
  open: boolean;
  onClose: () => void;
}

export const AdminChatSheet: React.FC<AdminChatSheetProps> = ({open, onClose}) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/55 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Admin Thinking Partner Chat"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-2xl rounded-t-3xl sm:rounded-2xl overflow-hidden shadow-2xl flex flex-col max-h-[88dvh] bg-[var(--surface-card)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="px-4 py-3 text-white flex items-center justify-between gap-3 shrink-0"
          style={{backgroundColor: '#0B2545'}}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-4 h-4 shrink-0" style={{color: '#D99B26'}} />
            <span className="font-bold text-sm truncate">Admin Thinking Partner</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Admin Chat"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-white/10 text-white shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-3 sm:p-4">
          <AdminAiStrategyChat />
        </div>
      </div>
    </div>
  );
};
