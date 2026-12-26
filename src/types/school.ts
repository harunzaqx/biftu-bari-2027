export type ThemeMode =
  | 'blue-white'
  | 'light'
  | 'dark'
  | 'sovereign-obsidian-gold'
  | 'sovereign-cyber-matrix';

export type CalendarDisplayMode = 'dual' | 'ec' | 'gc';

export type SortMode = 'newest' | 'oldest' | 'az' | 'za';

export type UserRole = 'MASTER_ADMIN' | 'Admin' | 'Teacher' | 'Student';

export type RouteId =
  | 'dashboard'
  | 'students'
  | 'teachers'
  | 'subjects'
  | 'attendance'
  | 'marks'
  | 'timetable'
  | 'analytics'
  | 'director'
  | 'finance'
  | 'print'
  | 'database'
  | 'recycle-bin'
  | 'settings'
  | 'sovereign'
  | 'relax';

export type RegistrationStatus =
  | 'Active'
  | 'Transferred'
  | 'Withdrawn'
  | 'Graduated';

export type CardStatus = 'Active' | 'Revoked' | 'Expired';
export type CardPrintStatus = 'Not Printed' | 'PDF Saved' | 'Printed' | 'Issued to Holder';
export type StreamType = 'General' | 'Natural Science' | 'Social Science';
export type AttendanceStatus = 'Present' | 'Absent' | 'Late' | 'Excused';
export type SemesterId = 'S1' | 'S2';
export type SyncProvider = 'none' | 'cloudflare-worker' | 'supabase' | 'firebase';

export interface SchoolCredential {
  accountId: string;
  username: string;
  displayName: string;
  role: UserRole;
  teacherId?: string;
  studentId?: string;
  passwordSalt: string; // base64 16 bytes
  passwordHash: string; // base64 PBKDF2-SHA256
  iterations?: number; // PBKDF2-SHA256 iteration count (defaults to 100000 for legacy records)
  recoveryPinHash: string; // base64 salted hash (salt:hash or salt:hash:iterations) or 'NONE'
  recoveryPhone?: string; // Normalized Ethiopian phone (+251... or 09...) for cloud password reset
  recoveryEmail?: string; // Normalized lowercase Gmail address for sign-in & password reset
  disabled?: boolean;
  canEnrollStudents?: boolean;
  sessionEpoch?: number;
  passwordUpdatedAt: string;
  deviceId: string;
  updatedAt: string;
  deletedAt?: string;
}

export interface AssessmentComponent {
  label: string;
  score: number;
  maxWeight: number;
}

export type SectionMaterialCategory =
  | 'SHORT_NOTE'
  | 'WORKSHEET'
  | 'ASSIGNMENT'
  | 'ANNOUNCEMENT';

export interface SectionMaterialItem {
  materialId: string;
  batchId?: string;
  sectionId: string;
  subjectId?: string;
  subjectName?: string;
  authorAccountId?: string;
  authorName: string;
  authorRole: string;
  category: SectionMaterialCategory;
  title: string;
  bodyText: string;
  dueDateEc?: string;
  dueDateGc?: string;
  hasAttachment?: boolean;
  attachmentR2Key?: string;
  attachmentName?: string;
  attachmentMime?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdminAnnouncementItem {
  announcementId: string;
  authorAccountId?: string;
  authorName: string;
  audienceGroup?: 'STAFF' | 'STUDENTS' | 'BOTH';
  staffScope?: string;
  targetTeacherIds?: string[];
  studentScope?: string;
  targetSectionIds?: string[];
  targetStudentIds?: string[];
  priority: 'NORMAL' | 'URGENT' | string;
  title: string;
  bodyText: string;
  channelsSent?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface StudentTrackSubjectMark {
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  continuous?: number;
  midterm?: number;
  finalExam?: number;
  components?: AssessmentComponent[];
  total: number;
  absentSkip: boolean;
  passThreshold: number;
  passed: boolean;
}

export interface StudentTrackYearSubject {
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  s1Total?: number | null;
  s2Total?: number | null;
  yearlyTotal: number;
}

export interface StudentTrackYearHistory {
  yearEc: string;
  grade: number;
  section: string;
  stream: string;
  folderLabel?: string;
  s1Average: number;
  s2Average: number;
  yearlyAverage: number;
  decision: string;
  subjects: StudentTrackYearSubject[];
  attendancePresent?: number;
  attendanceTotal?: number;
  isLegacyArchive?: boolean;
}

export interface StudentTrackData {
  id: string;
  fullName: string;
  gender?: 'Male' | 'Female';
  rollNumber?: number;
  grade: number;
  section: string;
  stream: string;
  folderId?: string;
  folderLabel: string;
  academicYear: string;
  activeSemester: SemesterId;
  registrationStatus: string;
  cardStatus: CardStatus;
  cardVersion: number;
  cardIssuedAt?: string;
  cardValidUntil?: string;
  identityPhotoStamped?: string;
  identityPhotoRaw?: string;
  schoolName: string;
  locationLine: string;
  regionLine: string;
  schoolPhone?: string;
  directorName?: string;
  directorTitle?: string;
  schoolLogo?: string;
  schoolStamp?: string;
  directorStamp?: string;
  directorSignature?: string;
  passMark: number;
  showDetailedStudentMarks?: boolean;
  subjects: StudentTrackSubjectMark[];
  s1Subjects: StudentTrackSubjectMark[];
  s2Subjects: StudentTrackSubjectMark[];
  s1Average: number;
  s2Average: number;
  semesterAverage: number;
  yearlyAverage: number;
  promotionStatus: 'Passing' | 'Needs Improvement' | 'Pending' | string;
  yearHistory?: StudentTrackYearHistory[];
  sectionMaterials?: SectionMaterialItem[];
  adminNotices?: AdminAnnouncementItem[];
}

export interface ClassFolder {
  id: string;
  grade: number;
  section: string;
  stream: StreamType;
  label: string;
  academicYearEc?: string;
  homeroomTeacherId?: string;
  monitorStudentId?: string;
  academicYear: string;
  capacity: number;
  updatedAt: string;
}

export interface AssessmentWeights {
  continuous: number;
  midterm: number;
  finalExam: number;
}

export type CurriculumGroup = 'G9_10' | 'G11_12_NATURAL' | 'G11_12_SOCIAL';

export interface Subject {
  id: string;
  subjectId?: string;
  code: string;
  name: string;
  curriculumGroups?: CurriculumGroup[];
  applicableScopes: string[];
  periodsPerWeekByGroup?: Partial<Record<CurriculumGroup, number>>;
  periodsPerWeekByScope?: Record<string, number>;
  includedSectionIds?: string[];
  excludedSectionIds?: string[];
  grades: number[];
  stream: 'All' | 'Natural Science' | 'Social Science';
  targetScope?: 'general' | 'naturalScience' | 'socialScience' | 'custom';
  targetClasses?: number[];
  targetStreams?: StreamType[];
  targetFolderIds?: string[];
  assessmentWeights?: AssessmentWeights;
  weeklyPeriods: number;
  passThreshold?: number;
  status?: 'active' | 'archived';
  createdAt?: string;
  updatedAt: string;
}

export interface TimetableConfig {
  startTime: string; // "08:00"
  periodDurationMinutes: number; // 40
  periodsPerDay: number; // 6
  breakAfterPeriod: number; // 3
  breakDurationMinutes: number; // 15
}

export interface TeacherAttendanceLog {
  id: string;
  date: string;
  teacherId: string;
  status: 'Present' | 'Absent' | 'Leave' | 'Late';
  substituteTeacherId?: string;
  note?: string;
  updatedAt: string;
}

export interface AcademicCalendarEvent {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD
  category: 'Exam' | 'Holiday' | 'Deadline' | 'Event';
  description?: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actor: string;
  action: string;
  detail: string;
}

export interface AddressInfo {
  region: string;
  zone: string;
  woreda: string;
  town: string;
  kebele: string;
}

export interface OriginInfo extends AddressInfo {
  previousSchoolName: string;
  lastGradeCompleted: string;
  previousStream: string;
  transferCertNo?: string;
}

export interface ExternalTranscriptEntry {
  id: string;
  academicYearEc: string;
  grade: number;
  schoolName: string;
  average: number;
  subjects?: Record<string, number>;
  remarks?: string;
  isLegacyArchive?: boolean;
}

export interface PreviousTranscriptGroups {
  general: ExternalTranscriptEntry[];
  naturalScience: ExternalTranscriptEntry[];
  socialScience: ExternalTranscriptEntry[];
}

export interface StudentYearSummary {
  yearEc: string;
  folderId: string;
  grade: number;
  section: string;
  stream: StreamType;
  s1Average: number;
  s2Average: number;
  yearlyAverage: number;
  rank: number;
  decision: 'Promoted' | 'Repeating' | 'Graduated' | 'Pending';
  subjectTotals: Record<string, number>;
  attendancePresent: number;
  attendanceTotal: number;
  isLegacyArchive?: boolean;
}

export type StudentConductCategory =
  | 'Commendation'
  | 'Guidance Note'
  | 'Conduct Warning';

export interface StudentConductEntry {
  id: string;
  category: StudentConductCategory;
  note: string;
  dateIso: string;
  dateEc: string;
  authorId: string;
  authorName: string;
  authorRole: string;
  createdAt?: string;
  updatedAt: string;
  deletedAt?: string;
}

export interface StudentRecord {
  id: string; // ENR-2019-0001
  fullName: string;
  gender: 'Male' | 'Female';
  dateOfBirth: string;
  rollNumber?: number;
  grade: number;
  section: string;
  stream: StreamType;
  folderId: string;
  academicYear: string;
  registrationStatus: RegistrationStatus;
  enrollmentType?: 'Active' | 'Transferred In';
  cardStatus: CardStatus;
  repeating?: boolean;
  isMonitor?: boolean;
  isLegacyArchive?: boolean;
  conductLogs?: StudentConductEntry[];
  guardianName?: string;
  motherName?: string;
  emergencyContactName?: string;
  emergencyContactNumber?: string;
  phone?: string;
  emergencyPhone?: string;
  address?: string;
  addressParts?: AddressInfo;
  emergencyAddress?: AddressInfo;
  origin?: OriginInfo;
  fin?: string; // digits only, max 12
  fan?: string; // digits only, max 16
  oebStuCode?: string; // digits only (4-20), preserved as string so leading zeros stay intact
  grade8AdmissionCode?: string; // exact 7-digit string preserving leading zeros
  previousSchool?: string;
  lastGrade?: string;
  originAddress?: string;
  identityPhotoRaw?: string;
  identityPhotoStamped?: string;
  cardPrintStatus?: CardPrintStatus;
  cardIssuedAt?: string;
  cardIssuedEpoch?: number;
  cardVersion?: number;
  cardValidUntil?: string;
  receiptR2Key?: string;
  transcriptR2Key?: string;
  ministryCardR2Key?: string;
  portraitR2Key?: string;
  idCardPdfR2Key?: string;
  idCardPdfUpdatedAt?: string;
  onlineEnrollmentHistory?: Array<{
    applicationCode: string;
    studentType: StudentAdmissionType;
    approvedAt: string;
    assignedGrade: number;
    assignedSection: string;
  }>;
  previousTranscripts?: PreviousTranscriptGroups;
  schoolYearHistory?: Record<string, StudentYearSummary>;
  enrolledAt: string;
  createdAt?: string;
  updatedAt: string;
  deletedAt?: string;
  purgeAt?: string;
  deviceId: string;
}

export interface TeacherRecord {
  id: string; // TCH-2019-0001
  fullName: string;
  gender: 'Male' | 'Female';
  assignedRole: string;
  subjects: string[]; // Subject IDs
  assignedFolderIds: string[]; // ClassFolder IDs
  subjectSectionPairs?: string[]; // Optional `${subjectId}::${folderId}` matrix pairs
  homeroomFolderId?: string;
  weeklyPeriods?: number;
  academicYear: string;
  registrationStatus: RegistrationStatus;
  employmentStatus?: 'Active' | 'On Leave' | 'Transferred Out';
  cardStatus: CardStatus;
  dateOfBirth?: string;
  fin?: string;
  fan?: string;
  address?: string;
  addressParts?: AddressInfo;
  emergencyAddress?: AddressInfo;
  emergencyContactName?: string;
  emergencyContactNumber?: string;
  phone?: string;
  emergencyPhone?: string;
  qualification: string;
  identityPhotoRaw?: string;
  identityPhotoStamped?: string;
  cardPrintStatus?: CardPrintStatus;
  cardIssuedAt?: string;
  cardIssuedEpoch?: number;
  cardVersion?: number;
  cardValidUntil?: string;
  isLegacyArchive?: boolean;
  createdAt?: string;
  updatedAt: string;
  deletedAt?: string;
  purgeAt?: string;
  deviceId: string;
}

export interface MarkRecord {
  id: string; // `${academicYear}_${semester}_${studentId}_${subjectId}`
  studentId: string;
  folderId: string;
  subjectId: string;
  academicYear: string;
  semester: SemesterId;
  continuous: number; // out of 40
  midterm: number; // out of 20
  finalExam: number; // out of 40
  total: number; // 0-100
  components?: AssessmentComponent[];
  absentSkip?: boolean;
  locked: boolean;
  updatedBy: string;
  updatedAt: string;
  deletedAt?: string;
  deviceId: string;
}

export interface AttendanceRecord {
  id: string; // `${date}_${folderId}_${subjectId||'homeroom'}_${studentId}`
  date: string; // YYYY-MM-DD
  folderId: string;
  subjectId: string | 'homeroom';
  studentId: string;
  status: AttendanceStatus;
  note?: string;
  recordedBy: string;
  updatedAt: string;
  deletedAt?: string;
  deviceId: string;
}

export interface TimetableSlot {
  id: string; // `${folderId}_${day}_${period}`
  folderId: string;
  day: 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri';
  period: number; // 1..7
  subjectId: string;
  teacherId: string;
  substituteTeacherId?: string;
  room?: string;
  updatedAt: string;
  deletedAt?: string;
  deviceId: string;
}

export type ExamType = 'Midterm' | 'Final';
export type ExamSessionSlot = 'Morning' | 'Afternoon';

export interface ExamScheduleSlot {
  id: string;
  academicYear: string;
  examType: ExamType;
  dateIso: string;
  session: ExamSessionSlot;
  startTime: string;
  endTime: string;
  grade: number;
  folderId: string;
  subjectId: string;
  room: string;
  invigilatorTeacherId: string;
  notes?: string;
  updatedAt: string;
  deletedAt?: string;
  deviceId: string;
}

export interface DirectorLog {
  id: string;
  date: string;
  category: 'Notice' | 'Transfer' | 'Discipline' | 'Approval' | 'Audit' | 'Letter';
  title: string;
  details: string;
  relatedPersonId?: string;
  status: 'Open' | 'Approved' | 'Closed';
  createdBy: string;
  updatedAt: string;
  deletedAt?: string;
  purgeAt?: string;
  deviceId: string;
  letterMeta?: {
    refNo: string;
    dateEc: string;
    dateIso: string;
    recipient: string;
    subject: string;
    cc: string;
    language: 'om' | 'am' | 'en' | 'bilingual';
    templateKey: string;
    includeDirectorStamp?: boolean;
  };
}

export interface ArchiveSectionSnapshot {
  folderId: string;
  label: string;
  grade: number;
  section: string;
  stream: StreamType;
  homeroomTeacherId?: string;
  monitorStudentId?: string;
  teacherIds: string[];
  subjectAssignments: Record<string, string>; // subjectId -> teacherId
  studentIds: string[];
}

export interface AcademicArchive {
  id: string;
  academicYear: string; // closing year label (e.g. "2019")
  closedAt: string;
  closedBy: string;
  studentCount: number;
  teacherCount: number;
  averageScore: number;
  passRate: number;
  notes: string;
  isLegacyArchive?: boolean;
  sections?: ArchiveSectionSnapshot[];
  studentSummaries?: StudentYearSummary[];
}

export interface SchoolYearHistoryItem {
  id: string;
  academicYear: string;
  event: string;
  date: string;
  actor: string;
}

export interface PreviousTranscript {
  id: string;
  studentId: string;
  academicYear: string;
  grade: number;
  stream?: StreamType;
  schoolName?: string;
  semesterAverage: number;
  rank: number;
  decision: 'Promoted' | 'Repeating' | 'Graduated' | 'Detained' | 'Pending';
  isLegacyArchive?: boolean;
}

export interface SyncOutboxItem {
  id: string;
  collection: SyncCollectionName;
  recordId: string;
  op: 'upsert' | 'delete';
  payload?: unknown;
  updatedAt: string;
  deletedAt?: string;
  deviceId: string;
  autoSyncPaused?: boolean;
  attemptCount?: number;
  lastAttemptAt?: string;
  lastError?: string;
  needsRetry?: boolean;
}

export type SyncCollectionName =
  | 'students'
  | 'teachers'
  | 'classFolders'
  | 'subjects'
  | 'marks'
  | 'attendance'
  | 'timetable'
  | 'examSchedules'
  | 'academicArchives'
  | 'schoolYearHistory'
  | 'previousTranscripts'
  | 'directorLogs'
  | 'directorOffice'
  | 'settings'
  | 'media'
  | 'credentials';

export interface SyncConflict {
  id: string;
  collection: 'students' | 'teachers';
  recordId: string;
  localRecord: StudentRecord | TeacherRecord;
  remoteRecord: StudentRecord | TeacherRecord;
  detectedAt: string;
}

export interface CloudSyncConfig {
  provider: SyncProvider;
  endpointUrl: string;
  publicKey: string;
  firebaseProjectId?: string;
  enabled: boolean;
  autoSyncEnabled?: boolean;
  autoSyncUserEdited?: boolean;
  configuredByUser?: boolean;
  lastSyncedAt?: string;
  lastCloudSyncAt?: string;
  lastSyncedEndpoint?: string;
  lastCredentialPullAt?: string;
}

export interface StampTransform {
  threshold: number; // 140..245
  softness: number; // 0..40
  inkBoost: number; // 0.8..2.2
  inkColor: 'original' | '#0B3B8C' | '#0B2545' | '#0B3D2E' | '#991B1B';
  rotationDeg: number; // -25..25
  scale: number; // 0.6..1.3
  opacity: number; // 0.4..0.95
  offsetX: number; // -20..20
  offsetY: number; // -20..20
}

export interface SchoolMediaAssets {
  schoolLogo: string;
  schoolStamp: string;
  directorStamp: string;
  directorSignature: string;
  campusPhoto?: string;
  includeDirectorStampOnCardBack?: boolean;
  schoolStampTransform?: StampTransform;
  directorStampTransform?: StampTransform;
}

export type StudentAdmissionType = 'New' | 'Promoted' | 'Repeated';

export type NewAdmissionSubtype = 'GRADE_9' | 'TRANSFERRED';

export type OnlineEnrollmentDecisionStatus =
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'REJECTED';

export interface OnlineEnrollmentConfig {
  bankName: string;
  accountHolderName: string;
  accountNumber: string;
  paymentInstruction: string;
  fees: Record<StudentAdmissionType, number>;
  newGrade9FeeEtb?: number;
  newTransferredFeeEtb?: number;
  promotedFeeEtb?: number;
  repeatedFeeEtb?: number;
  browserAlertsEnabled?: boolean;
}

export interface PublicEnrollmentConfig {
  schoolName: string;
  academicYear: string;
  bankName: string;
  accountHolderName: string;
  accountNumber: string;
  paymentInstruction: string;
  fees: Record<StudentAdmissionType, number>;
  newGrade9FeeEtb?: number;
  newTransferredFeeEtb?: number;
  promotedFeeEtb?: number;
  repeatedFeeEtb?: number;
  configured: boolean;
}

export interface OnlineEnrollmentApplicantProfile {
  enrollmentNumber?: string;
  newAdmissionSubtype?: NewAdmissionSubtype;
  fullName: string;
  gender: 'Male' | 'Female';
  dateOfBirth: string;
  grade: number;
  section: string;
  stream: StreamType;
  motherName?: string;
  guardianName?: string;
  phone?: string;
  emergencyContactName?: string;
  emergencyContactNumber?: string;
  emergencyPhone?: string;
  emergencyAddress?: AddressInfo;
  fin?: string;
  fan?: string;
  oebStuCode?: string;
  grade8AdmissionCode?: string;
  previousSchool?: string;
  lastGrade?: string;
  originAddress?: string;
  transferCertNo?: string;
  lastGradeCompleted?: string;
  previousStream?: string;
  address?: string;
  paymentReference?: string;
  paymentTxRef?: string;
  addressParts?: AddressInfo;
}

export interface DuplicateStudentMatch {
  id: string;
  fullName: string;
  grade: number;
  section: string;
  stream: string;
  matchReason: string;
}

export interface OnlineEnrollmentApplication {
  applicationCode: string;
  enrollmentNumber?: string | null;
  studentType: StudentAdmissionType;
  newAdmissionSubtype?: NewAdmissionSubtype | null;
  expectedFeeEtb: number;
  applicant: OnlineEnrollmentApplicantProfile;
  hasPortalCredential: boolean;
  receiptKey: string;
  transcriptKey?: string | null;
  ministryCardKey?: string | null;
  portraitKey: string | null;
  paymentTxRef?: string | null;
  decisionStatus: OnlineEnrollmentDecisionStatus;
  adminFeedback: string;
  assignedEnrollmentId: string | null;
  assignedGrade: number | null;
  assignedSection: string | null;
  submittedAt: string;
  decidedAt: string | null;
  updatedAt: string;
}

export interface OnlineEnrollmentSummary {
  pendingCount: number;
  latestPendingAt: string | null;
  latestApplicationCode: string | null;
}

export interface PublicEnrollmentStatus {
  found: boolean;
  message?: string;
  applicationCode?: string;
  enrollmentNumber?: string | null;
  studentType?: StudentAdmissionType;
  decisionStatus?: OnlineEnrollmentDecisionStatus;
  decidedAt?: string | null;
  adminFeedback?: string;
  assignedEnrollmentId?: string | null;
  assignedGrade?: number | null;
  assignedSection?: string | null;
}

export interface PublicVerifyMatch {
  ok: boolean;
  verified: boolean;
  exists: boolean;
  id: string;
  role?: 'Student' | 'Teacher';
  fullName?: string;
  gradeOrTitle?: string;
  section?: string;
  status?: string;
  cardStatus?: string;
  hasOebStuCode?: boolean;
}

export interface SchoolSettings {
  schoolName: string;
  locationLine: string;
  regionLine: string;
  schoolPhone?: string;
  academicYear: string; // E.C. year string e.g. "2019"
  activeSemester: SemesterId;
  calendarDisplayMode: CalendarDisplayMode;
  passMark: number;
  studentSortMode: SortMode;
  teacherSortMode: SortMode;
  theme: ThemeMode;
  autoLockMinutes: number;
  nextStudentSeq: number;
  nextTeacherSeq: number;
  nextTranscriptSeq?: number;
  nextLeavingCertSeq?: number;
  recordOfficerName?: string;
  demoDataPurgedAt?: string;
  isPureDemoSeed?: boolean;
  lockedSemesters: Record<string, boolean>;
  directorName: string;
  directorTitle?: string;
  deviceId: string;
  timetableConfig?: TimetableConfig;
  onlineEnrollment?: OnlineEnrollmentConfig;
  cloudSync: CloudSyncConfig;
  media: SchoolMediaAssets;
  logoUpdatedAt?: string;
  campusPhotoUpdatedAt?: string;
  campusPhotoOnMobile?: boolean;
  campusPhotoScrimOpacity?: number;
  publicSiteUrl?: string;
  showDetailedStudentMarks?: boolean;
  assistantDefaultLang?: 'en' | 'om' | 'am';
  assistantAutoRunSafeActions?: boolean;
  uiLanguage?: 'en' | 'om' | 'am';
  telegramWelcomeStickerId?: string;
  telegramSuccessAnimationId?: string;
  telegramCelebrationStickerId?: string;
  telegramGuideVideoR2Key?: string;
  telegramGuideVideoFileId?: string;
  telegramLogoAnimationR2Key?: string;
  telegramLogoAnimationFileId?: string;
  telegramSectionMedia?: Record<
    string,
    {
      source: 'auto' | 'custom';
      mediaType: 'photo' | 'animation';
      fileId?: string;
      r2Key?: string;
      contentType?: string;
      size?: number;
      updatedAt?: string;
    }
  >;
  lastSavedAt?: string;
}

export interface SchoolDatabaseSnapshot {
  students: StudentRecord[];
  teachers: TeacherRecord[];
  classFolders: ClassFolder[];
  subjects: Subject[];
  marks: MarkRecord[];
  attendance: AttendanceRecord[];
  timetable: TimetableSlot[];
  examSchedules?: ExamScheduleSlot[];
  teacherAttendance?: TeacherAttendanceLog[];
  calendarEvents?: AcademicCalendarEvent[];
  auditLogs?: AuditLogEntry[];
  directorLogs: DirectorLog[];
  academicArchives: AcademicArchive[];
  schoolYearHistory: SchoolYearHistoryItem[];
  previousTranscripts: PreviousTranscript[];
  idCardSnaps: Record<string, string>;
  idCardPdfs: Record<string, string>;
  credentials: SchoolCredential[];
  syncOutbox: SyncOutboxItem[];
  conflicts: SyncConflict[];
  settings: SchoolSettings;
}

export interface UndoEntry {
  id: string;
  label: string;
  createdAt: number;
  patch: Partial<
    Pick<
      SchoolDatabaseSnapshot,
      | 'students'
      | 'teachers'
      | 'marks'
      | 'attendance'
      | 'timetable'
      | 'examSchedules'
      | 'directorLogs'
      | 'classFolders'
      | 'subjects'
    >
  >;
}

export interface PublicVerificationPayload {
  v: 1;
  id: string;
  name: string;
  role: 'Student' | 'Teacher';
  detail: string;
  year: string;
  reg: RegistrationStatus;
  card: CardStatus;
  school: string;
  iat?: number;
  ver?: number;
}

export interface DrawerRestoreTarget {
  kind: 'Student' | 'Teacher';
  id: string;
}

export interface HistoryEntry {
  route: RouteId;
  folderId: string | null;
  tab: string | null;
  drawer?: DrawerRestoreTarget | null;
}

export interface IdCardTarget {
  id: string;
  kind: 'Student' | 'Teacher';
  nonce: number;
}

export interface NavigationIntent {
  route: RouteId;
  folderId?: string;
  tab?: string;
  disclosureIds?: string[];
  targetId?: string;
  focusInput?: boolean;
  personId?: string;
  personKind?: 'Student' | 'Teacher';
  returnDrawer?: DrawerRestoreTarget | null;
}

export type DeviceSessionStatus = 'active' | 'logged_out' | 'banned';

export type DeviceManageAction =
  | 'logout'
  | 'logout_others'
  | 'ban'
  | 'unban'
  | 'rename'
  | 'remove';

export interface DeviceSessionRecord {
  deviceId: string;
  accountId: string;
  username: string;
  role: UserRole;
  deviceLabel: string;
  platformSummary: string;
  status: DeviceSessionStatus;
  sessionEpoch: number;
  banReason?: string | null;
  firstSeenAt: string;
  lastLoginAt: string;
  lastSyncAt?: string | null;
  appVersion: string;
}

export interface DevicesOverviewResponse {
  ok: boolean;
  activeCount: number;
  loggedOutCount: number;
  bannedCount: number;
  devices: DeviceSessionRecord[];
}

export interface SessionState {
  isUnlocked: boolean;
  accountId: string | null;
  username: string | null;
  displayName: string | null;
  role: UserRole | null;
  teacherId?: string;
  studentId?: string;
  canEnrollStudents?: boolean;
  sessionEpoch?: number;
  isAnonymousMaster?: boolean;
  impersonatingRole?: 'Admin' | 'Teacher' | 'Student' | null;
  lastActiveAt: number;
  backgroundedAt: number | null;
  lastRouteBeforeLock: RouteId | null;
}

export interface RolloverDecision {
  studentId: string;
  action: 'Promote' | 'Repeat' | 'Graduate';
  targetStream?: 'Natural Science' | 'Social Science';
  yearlyAverage: number;
  s1Average: number;
  s2Average: number;
  rank: number;
}

export type AssistantMemoryCategory = 'RULE' | 'GOAL' | 'PREFERENCE' | 'NOTE';

export interface AssistantMemoryItem {
  memoryId: string;
  category: AssistantMemoryCategory;
  content: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export type AssistantActionType =
  | 'SEND_ANNOUNCEMENT'
  | 'PUBLISH_MATERIAL'
  | 'TOGGLE_DETAILED_MARKS'
  | 'DRAFT_OFFICIAL_LETTER'
  | 'OPEN_PENDING_APPROVALS'
  | 'RUN_TERM_READINESS_CHECK'
  | 'TRIGGER_CLOUD_SYNC'
  | 'OPEN_PROMOTION_PREVIEW'
  | 'SAVE_MEMORY_RULE'
  | 'DELETE_MEMORY_RULE'
  | 'NAVIGATE_VIEW';

export type AssistantActionRisk = 'safe' | 'confirm';

export interface AssistantProposedAction {
  id: string;
  type: AssistantActionType;
  riskLevel: AssistantActionRisk;
  title: string;
  summary: string;
  impact: string;
  params: Record<string, unknown>;
}

export interface AssistantActionExecutionRecord {
  status: 'done' | 'error';
  executedAtLabel: string;
  message: string;
}

export type AuditActionType =
  | 'CREATED'
  | 'UPDATED'
  | 'STORED_MEDIA'
  | 'SOFT_DELETED'
  | 'RESTORED'
  | 'PERMANENT_PURGED'
  | 'APPROVED'
  | 'REJECTED'
  | 'AUTH_EVENT'
  | 'SETTINGS_CHANGED';

export interface AuditLedgerEntry {
  auditId: string;
  actionType: AuditActionType;
  collection: string;
  recordId: string;
  summary: string;
  actorId: string;
  actorName: string;
  actorRole: string;
  beforeJson?: string | null;
  afterJson?: string | null;
  createdAt: string;
}

export interface SovereignLockdownState {
  pauseEnrollments: boolean;
  freezeNonMasterEdits: boolean;
  bannerMessage: string;
  updatedAt?: string;
}

export interface SovereignStoragePrefixStats {
  prefix: string;
  count: number;
  totalBytes: number;
}

export interface SovereignHealthSnapshot {
  ok: boolean;
  checkedAt: string;
  d1LatencyMs: number;
  r2LatencyMs: number;
  d1RowCounts: Record<string, number>;
  geminiConfigured: boolean;
  geminiModel: string;
  cbeSmsCount: number;
  lastCbeSmsAt: string | null;
  telegramConfigured: boolean;
  smsGatewayConfigured: boolean;
  lockdown: SovereignLockdownState;
}


