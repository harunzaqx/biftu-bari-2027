import type {
  AssistantMemoryCategory,
  AssistantMemoryItem,
  AssistantProposedAction,
  NavigationIntent,
  RouteId,
  SchoolDatabaseSnapshot,
  SchoolSettings,
  SectionMaterialCategory,
  SessionState,
} from '../types/school';
import {
  publishSectionMaterial,
  sendAdminAnnouncement,
} from '../services/learningHubService';
import {
  APPLY_LETTER_DRAFT_EVENT,
  PENDING_LETTER_DRAFT_SS_KEY,
  computeLocalTermReadiness,
  containsSensitiveMemoryData,
  findMatchingMemory,
  type PendingLetterDraft,
} from './assistantContext';

export interface AssistantActionContext {
  snapshot: SchoolDatabaseSnapshot;
  settings: SchoolSettings;
  session: SessionState;
  memories: AssistantMemoryItem[];
  updateSettings: (patch: Partial<SchoolSettings>) => void;
  navigateAndScrollTo: (intent: NavigationIntent) => void;
  checkForUpdateAndSync: () => Promise<void>;
  onAddMemory: (
    category: AssistantMemoryCategory,
    content: string,
  ) => Promise<{ok: boolean; message: string}>;
  onDeleteMemory: (memoryId: string) => Promise<{ok: boolean; message: string}>;
  showToast: (msg: string) => void;
  onCloseSheet?: () => void;
}

const VALID_ROUTES = new Set<RouteId>([
  'dashboard',
  'students',
  'teachers',
  'marks',
  'attendance',
  'timetable',
  'analytics',
  'director',
  'print',
  'database',
  'recycle-bin',
  'settings',
]);

function resolveSectionIdsFromAction(
  snapshot: SchoolDatabaseSnapshot,
  params: Record<string, unknown>,
): string[] {
  const grade = typeof params.grade === 'number' ? params.grade : null;
  const rawCodes = Array.isArray(params.sectionCodes)
    ? params.sectionCodes.filter((x): x is string => typeof x === 'string')
    : [];
  const rawIds = Array.isArray(params.sectionIds)
    ? params.sectionIds.filter((x): x is string => typeof x === 'string')
    : [];
  const matched = new Set<string>();
  for (const id of rawIds) {
    if (snapshot.classFolders.some((f) => f.id === id)) matched.add(id);
  }
  for (const code of rawCodes) {
    const norm = code.trim().toUpperCase();
    for (const f of snapshot.classFolders) {
      const fCode = `G${f.grade}${f.section}${
        f.stream === 'Natural Science' ? '-N' : f.stream === 'Social Science' ? '-S' : ''
      }`.toUpperCase();
      const shortCode = `G${f.grade}${f.section}`.toUpperCase();
      if (norm === fCode || norm === shortCode || f.label.toUpperCase().includes(norm)) {
        matched.add(f.id);
      }
    }
  }
  if (matched.size === 0 && grade !== null) {
    for (const f of snapshot.classFolders) {
      if (f.grade === grade) matched.add(f.id);
    }
  }
  if (matched.size === 0 && snapshot.classFolders.length > 0) {
    matched.add(snapshot.classFolders[0].id);
  }
  return Array.from(matched);
}

/**
 * Executes a single schema-validated Admin Assistant action directly through existing
 * validated app and Worker handlers.
 */
export async function executeAssistantAction(
  action: AssistantProposedAction,
  ctx: AssistantActionContext,
): Promise<{ok: boolean; message: string}> {
  const {params} = action;
  const {snapshot, settings, session} = ctx;

  try {
    switch (action.type) {
      case 'SEND_ANNOUNCEMENT': {
        const title = String(params.title || action.title || 'School Notice').trim().slice(0, 160);
        const bodyText = String(params.bodyText || params.body || action.summary || '').trim().slice(0, 4000);
        if (!title || !bodyText) {
          return {ok: false, message: 'Announcement title and message are required.'};
        }
        const audienceRaw = String(params.audienceGroup || 'STUDENTS').toUpperCase();
        const audienceGroup: 'STAFF' | 'STUDENTS' | 'BOTH' =
          audienceRaw === 'STAFF' || audienceRaw === 'BOTH' ? audienceRaw : 'STUDENTS';
        const staffScope =
          typeof params.staffScope === 'string' ? params.staffScope.toUpperCase() : 'ALL';
        const studentScope =
          typeof params.studentScope === 'string' ? params.studentScope.toUpperCase() : 'ALL';
        const priority: 'NORMAL' | 'URGENT' =
          String(params.priority || 'NORMAL').toUpperCase() === 'URGENT' ? 'URGENT' : 'NORMAL';
        const rawChannels = Array.isArray(params.channels)
          ? params.channels.map((c) => String(c).toUpperCase())
          : ['PORTAL'];
        const channels = rawChannels.filter(
          (c): c is 'PORTAL' | 'TELEGRAM' | 'SMS' =>
            c === 'PORTAL' || c === 'TELEGRAM' || c === 'SMS',
        );
        if (!channels.includes('PORTAL')) channels.unshift('PORTAL');

        const targetSectionIds =
          studentScope === 'SECTIONS'
            ? resolveSectionIdsFromAction(snapshot, params)
            : undefined;

        const targetStudentIds =
          studentScope === 'CLASS_MONITORS'
            ? snapshot.classFolders
                .map((f) => f.monitorStudentId)
                .filter((id): id is string => Boolean(id))
            : undefined;

        const res = await sendAdminAnnouncement(settings.cloudSync, settings.deviceId, {
          authorAccountId: session.accountId || 'ADMIN',
          authorName: session.displayName || 'School Administration',
          audienceGroup,
          staffScope: audienceGroup === 'STAFF' || audienceGroup === 'BOTH' ? staffScope : undefined,
          studentScope:
            audienceGroup === 'STUDENTS' || audienceGroup === 'BOTH'
              ? studentScope === 'CLASS_MONITORS' && targetStudentIds && targetStudentIds.length > 0
                ? 'SPECIFIC_STUDENTS'
                : studentScope
              : undefined,
          targetSectionIds,
          targetStudentIds,
          priority,
          title,
          bodyText,
          channels,
        });
        if (!res.ok) {
          return {ok: false, message: res.error || 'Could not dispatch announcement.'};
        }
        const monitorNote =
          studentScope === 'CLASS_MONITORS' && (!targetStudentIds || targetStudentIds.length === 0)
            ? ' (Note: no Class Monitors are assigned yet — dispatched to portal scope.)'
            : '';
        ctx.showToast(`Announcement sent: ${title}`);
        return {
          ok: true,
          message: `Published "${title}" via ${(res.channelsSent || ['PORTAL']).join(', ')}${monitorNote}`,
        };
      }

      case 'PUBLISH_MATERIAL': {
        const title = String(params.title || action.title || 'Learning Resource').trim().slice(0, 140);
        const bodyText = String(params.bodyText || params.body || action.summary || '').trim().slice(0, 3000);
        if (!title || !bodyText) {
          return {ok: false, message: 'Material title and content are required.'};
        }
        const catRaw = String(params.category || 'WORKSHEET').toUpperCase();
        const category: SectionMaterialCategory =
          catRaw === 'SHORT_NOTE' ||
          catRaw === 'WORKSHEET' ||
          catRaw === 'ASSIGNMENT' ||
          catRaw === 'ANNOUNCEMENT'
            ? catRaw
            : 'WORKSHEET';
        const sectionIds = resolveSectionIdsFromAction(snapshot, params);
        const subjectName = typeof params.subjectName === 'string' ? params.subjectName.toLowerCase() : '';
        const matchedSubject = subjectName
          ? snapshot.subjects.find(
              (s) =>
                s.status !== 'archived' &&
                (s.name.toLowerCase().includes(subjectName) ||
                  s.code.toLowerCase() === subjectName),
            )
          : undefined;

        const res = await publishSectionMaterial(settings.cloudSync, settings.deviceId, {
          authorAccountId: session.accountId || 'ADMIN',
          authorName: session.displayName || 'School Administration',
          authorRole: 'Admin',
          sectionIds,
          subjectId: matchedSubject?.id,
          category,
          title,
          bodyText,
        });
        if (!res.ok) {
          return {ok: false, message: res.error || 'Could not publish learning hub notice.'};
        }
        ctx.showToast(`Published to ${sectionIds.length} section(s)`);
        return {
          ok: true,
          message: `Published "${title}" to ${sectionIds.length} section(s) in the Learning Hub.`,
        };
      }

      case 'TOGGLE_DETAILED_MARKS': {
        const nextVal =
          typeof params.enabled === 'boolean'
            ? params.enabled
            : !Boolean(settings.showDetailedStudentMarks);
        ctx.updateSettings({showDetailedStudentMarks: nextVal});
        try {
          localStorage.setItem('biftu_bari_show_detailed_marks_v1', nextVal ? '1' : '0');
        } catch {
          // ignore quota errors
        }
        ctx.showToast(
          nextVal
            ? 'Detailed assessment marks are now visible to students.'
            : 'Detailed assessment marks are now hidden from students.',
        );
        return {
          ok: true,
          message: `Show Detailed Assessment Marks turned ${nextVal ? 'ON' : 'OFF'} (queued for cloud sync).`,
        };
      }

      case 'DRAFT_OFFICIAL_LETTER': {
        const rawLang = String(params.language || settings.assistantDefaultLang || 'om');
        const language: PendingLetterDraft['language'] =
          rawLang === 'am' || rawLang === 'en' || rawLang === 'bilingual' ? rawLang : 'om';
        const rawType = String(params.letterType || 'official');
        const letterType: PendingLetterDraft['letterType'] =
          rawType === 'summons' ||
          rawType === 'transfer' ||
          rawType === 'warning' ||
          rawType === 'certificate' ||
          rawType === 'cooperation'
            ? rawType
            : 'official';
        const draft: PendingLetterDraft = {
          language,
          letterType,
          recipient: String(params.recipient || '').trim(),
          subject: String(params.subject || action.title || '').trim(),
          body: String(params.body || params.bodyText || '').trim(),
          cc: typeof params.cc === 'string' ? params.cc.trim() : '',
        };
        try {
          sessionStorage.setItem(PENDING_LETTER_DRAFT_SS_KEY, JSON.stringify(draft));
          window.dispatchEvent(new CustomEvent(APPLY_LETTER_DRAFT_EVENT));
        } catch {
          // ignore storage errors
        }
        ctx.navigateAndScrollTo({route: 'director', tab: 'letters'});
        ctx.onCloseSheet?.();
        ctx.showToast('Official letter draft loaded in Director Office.');
        return {
          ok: true,
          message: `Opened Official Letter Composer pre-filled in ${language.toUpperCase()} (${draft.subject || letterType}).`,
        };
      }

      case 'OPEN_PENDING_APPROVALS': {
        ctx.navigateAndScrollTo({
          route: 'students',
          tab: 'pending-approvals',
          disclosureIds: ['nav-enroll'],
        });
        ctx.onCloseSheet?.();
        return {ok: true, message: 'Opened Pending Online Approvals.'};
      }

      case 'RUN_TERM_READINESS_CHECK': {
        const report = computeLocalTermReadiness(snapshot, settings);
        if (report.missingSlots === 0 && report.sectionGaps.length === 0) {
          return {
            ok: true,
            message: `Term ${settings.academicYear} E.C. (${settings.activeSemester}) is 100% ready — all ${report.expectedSlots} mark slots are recorded.`,
          };
        }
        const topSummary = report.sectionGaps
          .slice(0, 3)
          .map((g) => `${g.sectionCode} (${g.missingMarkSlots} missing marks${g.unstaffedSubjects > 0 ? `, ${g.unstaffedSubjects} unstaffed` : ''})`)
          .join(' · ');
        return {
          ok: true,
          message: `Readiness ${report.completionPct}% (${report.missingSlots} missing mark slots). Top gaps: ${topSummary}`,
        };
      }

      case 'TRIGGER_CLOUD_SYNC': {
        await ctx.checkForUpdateAndSync();
        return {ok: true, message: 'Cloud sync check and outbox flush triggered.'};
      }

      case 'OPEN_PROMOTION_PREVIEW': {
        ctx.navigateAndScrollTo({route: 'settings', tab: 'academic'});
        ctx.onCloseSheet?.();
        ctx.showToast('Opened Academic Year settings — launch Rollover Wizard to preview promotions.');
        return {
          ok: true,
          message: 'Opened Academic & Gradebook settings for promotion rollover preview.',
        };
      }

      case 'SAVE_MEMORY_RULE': {
        const rawCat = String(params.category || 'RULE').toUpperCase();
        const category: AssistantMemoryCategory =
          rawCat === 'GOAL' || rawCat === 'PREFERENCE' || rawCat === 'NOTE' ? rawCat : 'RULE';
        const content = String(params.content || '').trim();
        const err = containsSensitiveMemoryData(content);
        if (err) return {ok: false, message: err};
        return await ctx.onAddMemory(category, content);
      }

      case 'DELETE_MEMORY_RULE': {
        const query = String(params.memoryId || params.query || '').trim();
        const match = findMatchingMemory(ctx.memories, query);
        if (!match) {
          return {ok: false, message: `No matching saved rule found for "${query}".`};
        }
        return await ctx.onDeleteMemory(match.memoryId);
      }

      case 'NAVIGATE_VIEW': {
        const rawRoute = String(params.route || 'dashboard').toLowerCase() as RouteId;
        const route: RouteId = VALID_ROUTES.has(rawRoute) ? rawRoute : 'dashboard';
        ctx.navigateAndScrollTo({route});
        ctx.onCloseSheet?.();
        return {ok: true, message: `Navigated to ${route}.`};
      }

      default:
        return {ok: false, message: 'Unsupported action type.'};
    }
  } catch {
    return {ok: false, message: 'Unexpected error executing action.'};
  }
}
