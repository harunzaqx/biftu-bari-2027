import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {
  BookOpen,
  FileText,
  Loader2,
  Paperclip,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import {
  deleteSectionMaterial,
  fetchSectionMaterials,
  publishSectionMaterial,
} from '../services/learningHubService';
import type {
  SectionMaterialCategory,
  SectionMaterialItem,
} from '../types/school';

interface LearningHubPanelProps {
  onClose: () => void;
}

const MAX_ATTACHMENT_BYTES = 4.5 * 1024 * 1024;
const ALLOWED_MIME_REGEX =
  /^(application\/pdf|image\/png|image\/jpeg|image\/webp|application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document)$/i;

export const LearningHubPanel: React.FC<LearningHubPanelProps> = ({onClose}) => {
  const {
    settings,
    snapshot,
    visibleFolders,
    session,
    isAdmin,
    showToast,
  } = useSchool();

  const [materials, setMaterials] = useState<SectionMaterialItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Form state
  const [targetMode, setTargetMode] = useState<'selected' | 'grade' | 'all'>('selected');
  const [selectedSectionIds, setSelectedSectionIds] = useState<string[]>(() =>
    visibleFolders[0] ? [visibleFolders[0].id] : [],
  );
  const [selectedGrade, setSelectedGrade] = useState<number>(visibleFolders[0]?.grade || 9);
  const [category, setCategory] = useState<SectionMaterialCategory>('SHORT_NOTE');
  const [subjectId, setSubjectId] = useState<string>('');
  const [title, setTitle] = useState('');
  const [bodyText, setBodyText] = useState('');
  const [dueDateEc, setDueDateEc] = useState('');
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null);

  const activeTeacher = useMemo(
    () =>
      !isAdmin && session.teacherId
        ? snapshot.teachers.find((t) => t.id === session.teacherId && !t.deletedAt)
        : undefined,
    [isAdmin, session.teacherId, snapshot.teachers],
  );

  // Strict RBAC section scoping for teachers
  const allowedFolders = useMemo(() => {
    if (isAdmin) return visibleFolders;
    if (!activeTeacher) return [];
    const allowedSet = new Set([
      ...(activeTeacher.assignedFolderIds || []),
      ...(activeTeacher.homeroomFolderId ? [activeTeacher.homeroomFolderId] : []),
    ]);
    return visibleFolders.filter((f) => allowedSet.has(f.id));
  }, [isAdmin, visibleFolders, activeTeacher]);

  const allowedSubjects = useMemo(() => {
    const active = snapshot.subjects.filter((s) => s.status !== 'archived');
    if (isAdmin) return active;
    if (!activeTeacher) return [];
    const subSet = new Set(activeTeacher.subjects || []);
    return active.filter((s) => subSet.has(s.id));
  }, [isAdmin, snapshot.subjects, activeTeacher]);

  const loadMaterials = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    const res = await fetchSectionMaterials(
      settings.cloudSync,
      settings.deviceId,
      isAdmin ? undefined : {authorAccountId: session.accountId || undefined},
    );
    if (!res.ok) {
      setErrorMsg(res.error || 'Could not load learning materials.');
      setMaterials([]);
    } else {
      setMaterials(res.materials);
    }
    setLoading(false);
  }, [settings.cloudSync, settings.deviceId, isAdmin, session.accountId]);

  useEffect(() => {
    void loadMaterials();
  }, [loadMaterials]);

  const toggleSectionId = (id: string) => {
    setSelectedSectionIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setErrorMsg('');
    const file = e.target.files?.[0];
    if (!file) {
      setAttachmentFile(null);
      return;
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      setErrorMsg('Attachment must be smaller than 4.5 MB.');
      e.target.value = '';
      setAttachmentFile(null);
      return;
    }
    const extOk = /\.(pdf|png|jpe?g|webp|docx)$/i.test(file.name);
    if (!ALLOWED_MIME_REGEX.test(file.type) && !extOk) {
      setErrorMsg('Allowed attachment formats: PDF, PNG, JPEG, WebP, or DOCX.');
      e.target.value = '';
      setAttachmentFile(null);
      return;
    }
    setAttachmentFile(file);
  };

  const resolveTargetSections = (): string[] => {
    if (isAdmin && targetMode === 'all') {
      return allowedFolders.map((f) => f.id);
    }
    if (isAdmin && targetMode === 'grade') {
      return allowedFolders.filter((f) => f.grade === selectedGrade).map((f) => f.id);
    }
    const allowedSet = new Set(allowedFolders.map((f) => f.id));
    return selectedSectionIds.filter((id) => allowedSet.has(id));
  };

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    const targets = resolveTargetSections();
    if (targets.length === 0) {
      setErrorMsg('Select at least one target class section.');
      return;
    }
    if (!title.trim()) {
      setErrorMsg('Enter a clear title.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await publishSectionMaterial(settings.cloudSync, settings.deviceId, {
        authorAccountId: session.accountId || (isAdmin ? 'admin' : 'teacher'),
        authorName: session.displayName || session.username || (isAdmin ? 'Admin' : 'Teacher'),
        authorRole: isAdmin ? 'Admin' : 'Teacher',
        teacherId: isAdmin ? undefined : session.teacherId,
        sectionIds: targets,
        subjectId: subjectId || undefined,
        category,
        title: title.trim(),
        bodyText: bodyText.trim(),
        dueDateEc: dueDateEc.trim() || undefined,
        attachmentFile,
      });
      if (!res.ok) {
        setErrorMsg(res.error || 'Failed to publish material.');
        return;
      }
      showToast(`Published to ${targets.length} section(s).`);
      setTitle('');
      setBodyText('');
      setDueDateEc('');
      setAttachmentFile(null);
      await loadMaterials();
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (materialId: string) => {
    const res = await deleteSectionMaterial(settings.cloudSync, settings.deviceId, materialId);
    if (!res.ok) {
      setErrorMsg(res.error || 'Could not remove item.');
      return;
    }
    showToast('Moved to 7-day Recycle Bin.');
    setMaterials((prev) => prev.filter((m) => m.materialId !== materialId));
  };

  const sectionLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    snapshot.classFolders.forEach((f) => map.set(f.id, f.label));
    return map;
  }, [snapshot.classFolders]);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Section Learning Hub"
      onClick={onClose}
    >
      <div
        className="bb-card w-full max-w-4xl max-h-[92dvh] rounded-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="px-4 sm:px-6 py-3.5 border-b flex items-center justify-between gap-2 shrink-0"
          style={{borderColor: 'var(--border-subtle)'}}
        >
          <div className="flex items-center gap-2 min-w-0">
            <BookOpen className="w-5 h-5 shrink-0" style={{color: 'var(--brand-primary)'}} />
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold truncate">Section Learning Hub</h2>
              <p className="text-[11px] truncate" style={{color: 'var(--text-muted)'}}>
                Post notes, worksheets, assignments, or class notices for students
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-[var(--brand-soft)]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
          <form onSubmit={handlePublish} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Category</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as SectionMaterialCategory)}
                  className="bb-input w-full text-xs sm:text-sm"
                >
                  <option value="SHORT_NOTE">Short Note</option>
                  <option value="WORKSHEET">Worksheet</option>
                  <option value="ASSIGNMENT">Assignment</option>
                  <option value="ANNOUNCEMENT">Class Notice</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Subject (Optional)</label>
                <select
                  value={subjectId}
                  onChange={(e) => setSubjectId(e.target.value)}
                  className="bb-input w-full text-xs sm:text-sm"
                >
                  <option value="">General / Homeroom</option>
                  {allowedSubjects.map((sub) => (
                    <option key={sub.id} value={sub.id}>
                      {sub.name} ({sub.code})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold">Target Sections</span>
                {isAdmin && (
                  <div className="flex gap-1.5">
                    {(
                      [
                        {id: 'selected', label: 'Pick Sections'},
                        {id: 'grade', label: 'Whole Grade'},
                        {id: 'all', label: 'All Sections'},
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setTargetMode(m.id)}
                        className="px-2.5 py-1 rounded-lg text-[11px] font-semibold border"
                        style={
                          targetMode === m.id
                            ? {
                                backgroundColor: 'var(--brand-primary)',
                                color: '#FFFFFF',
                                borderColor: 'var(--brand-primary)',
                              }
                            : {borderColor: 'var(--border-subtle)'}
                        }
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {isAdmin && targetMode === 'grade' ? (
                <select
                  value={selectedGrade}
                  onChange={(e) => setSelectedGrade(Number(e.target.value))}
                  className="bb-input w-full sm:w-48 text-xs"
                >
                  {[9, 10, 11, 12].map((g) => (
                    <option key={g} value={g}>
                      All Grade {g} Sections
                    </option>
                  ))}
                </select>
              ) : isAdmin && targetMode === 'all' ? (
                <p className="text-xs" style={{color: 'var(--text-muted)'}}>
                  Will post to all {allowedFolders.length} active class sections.
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto">
                  {allowedFolders.length === 0 ? (
                    <p className="text-xs" style={{color: 'var(--status-warning-text)'}}>
                      No assigned class sections found for your account.
                    </p>
                  ) : (
                    allowedFolders.map((f) => {
                      const active = selectedSectionIds.includes(f.id);
                      return (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => toggleSectionId(f.id)}
                          className="min-h-[34px] px-2.5 rounded-lg text-xs font-medium border transition-colors"
                          style={
                            active
                              ? {
                                  backgroundColor: 'var(--brand-soft)',
                                  color: 'var(--brand-primary)',
                                  borderColor: 'var(--brand-primary)',
                                }
                              : {borderColor: 'var(--border-subtle)'}
                          }
                        >
                          {f.label}
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold mb-1">Title</label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., Chapter 4 Linear Equations Practice"
                  className="bb-input w-full text-[16px] sm:text-sm"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Due Date E.C. (Optional)</label>
                <input
                  type="text"
                  value={dueDateEc}
                  onChange={(e) => setDueDateEc(e.target.value)}
                  placeholder="e.g., Megabit 12, 2019"
                  className="bb-input w-full text-[16px] sm:text-sm"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Instructions / Summary</label>
              <textarea
                value={bodyText}
                onChange={(e) => setBodyText(e.target.value)}
                rows={3}
                placeholder="Write clear short notes or assignment instructions..."
                className="bb-input w-full text-[16px] sm:text-sm py-2"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="bb-btn-secondary min-h-[42px] px-3 inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
                <Paperclip className="w-4 h-4" />
                <span>{attachmentFile ? attachmentFile.name : 'Attach File (PDF/Image/DOCX < 4.5 MB)'}</span>
                <input
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg,.webp,.docx"
                  onChange={handleFileChange}
                  className="sr-only"
                />
              </label>

              <button
                type="submit"
                disabled={submitting || allowedFolders.length === 0}
                className="bb-btn-primary min-h-[44px] px-5 inline-flex items-center gap-2 text-xs font-bold"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Publishing...</span>
                  </>
                ) : (
                  <>
                    <Plus className="w-4 h-4" />
                    <span>Publish to Students</span>
                  </>
                )}
              </button>
            </div>

            {errorMsg && (
              <p className="text-xs font-medium" role="alert" style={{color: 'var(--status-danger-text)'}}>
                {errorMsg}
              </p>
            )}
          </form>

          <div className="pt-4 border-t space-y-3" style={{borderColor: 'var(--border-subtle)'}}>
            <h3 className="text-xs font-bold uppercase tracking-wider" style={{color: 'var(--text-muted)'}}>
              Published Materials ({materials.length})
            </h3>
            {loading ? (
              <div className="py-6 flex items-center justify-center gap-2 text-xs" style={{color: 'var(--text-muted)'}}>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Loading materials...</span>
              </div>
            ) : materials.length === 0 ? (
              <p className="text-xs py-4" style={{color: 'var(--text-muted)'}}>
                No learning materials posted yet.
              </p>
            ) : (
              <div className="space-y-2.5">
                {materials.map((m) => (
                  <div
                    key={m.materialId}
                    className="rounded-xl border p-3.5 flex items-start justify-between gap-3"
                    style={{backgroundColor: 'var(--surface-elevated)', borderColor: 'var(--border-subtle)'}}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span
                          className="px-2 py-0.5 rounded-full font-semibold"
                          style={{backgroundColor: 'var(--brand-soft)', color: 'var(--brand-primary)'}}
                        >
                          {m.category.replace('_', ' ')}
                        </span>
                        <span className="font-semibold">
                          {sectionLabelMap.get(m.sectionId) || m.sectionId}
                        </span>
                        {m.hasAttachment && (
                          <span className="inline-flex items-center gap-1" style={{color: 'var(--text-muted)'}}>
                            <FileText className="w-3 h-3" />
                            {m.attachmentName || 'Attachment'}
                          </span>
                        )}
                      </div>
                      <div className="text-sm font-bold break-words">{m.title}</div>
                      {m.bodyText && (
                        <p className="text-xs line-clamp-2" style={{color: 'var(--text-secondary)'}}>
                          {m.bodyText}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDelete(m.materialId)}
                      aria-label={`Delete ${m.title}`}
                      className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg hover:bg-red-500/10 shrink-0"
                      style={{color: 'var(--status-danger-text)'}}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
