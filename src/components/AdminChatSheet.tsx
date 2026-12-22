import React from 'react';
import {Sparkles, X} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import {AdminAiStrategyChat} from './AdminAiStrategyChat';

interface AdminChatSheetProps {
  open: boolean;
  onClose: () => void;
}

export const AdminChatSheet: React.FC<AdminChatSheetProps> = ({open, onClose}) => {
  const {isAdmin, session} = useSchool();
  if (!open || !isAdmin || !session.isUnlocked) return null;

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/55 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Assistant — Admin Work Partner"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-2xl rounded-t-3xl sm:rounded-2xl overflow-hidden shadow-2xl flex flex-col h-[90dvh] sm:h-[740px] max-h-[92dvh] bg-[var(--surface-card)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="px-4 py-3 text-white flex items-center justify-between gap-3 shrink-0 border-b"
          style={{backgroundColor: '#0B2545', borderColor: 'rgba(217, 155, 38, 0.35)'}}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
              style={{backgroundColor: 'rgba(217, 155, 38, 0.2)', color: '#F6C453'}}
            >
              <Sparkles className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <div className="font-bold text-sm sm:text-base leading-tight truncate">
                Assistant
              </div>
              <div className="text-[11px] leading-tight text-white/80 truncate">
                Admin Work Partner • Live School Co-Pilot
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Assistant"
            className="w-11 h-11 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-white/10 text-white shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <AdminAiStrategyChat embedded onCloseSheet={onClose} />
      </div>
    </div>
  );
};
