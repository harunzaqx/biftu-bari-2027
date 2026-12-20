import type {
  AttendanceRecord,
  ClassFolder,
  DirectorLog,
  MarkRecord,
  SchoolDatabaseSnapshot,
  SchoolSettings,
  StudentRecord,
  Subject,
  TeacherRecord,
  TimetableSlot,
} from '../types/school';
import {getDefaultCloudSyncConfig} from '../utils/cloudSyncConfig';

export const SCHOOL_CREST_URL = '/src/assets/images/biftu_bari_crest_1797686940238.jpg';
export const SCHOOL_CAMPUS_URL = '/src/assets/images/biftu_bari_campus_1797686940303.jpg';

/**
 * Canonical Ethiopian Secondary School sections (Grades 9–12, Streams & Sections).
 * Seeded idempotently and shared across every view.
 */
export function buildDefaultClassFolders(academicYear = '2019'): ClassFolder[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'G9-A',
      grade: 9,
      section: 'A',
      stream: 'General',
      label: 'Grade 9 — Section A',
      academicYear,
      academicYearEc: academicYear,
      capacity: 45,
      updatedAt: now,
    },
    {
      id: 'G10-A',
      grade: 10,
      section: 'A',
      stream: 'General',
      label: 'Grade 10 — Section A',
      academicYear,
      academicYearEc: academicYear,
      capacity: 45,
      updatedAt: now,
    },
    {
      id: 'G11-NAT-A',
      grade: 11,
      section: 'A',
      stream: 'Natural Science',
      label: 'Grade 11 — Natural Science — Section A',
      academicYear,
      academicYearEc: academicYear,
      capacity: 40,
      updatedAt: now,
    },
    {
      id: 'G11-SOC-A',
      grade: 11,
      section: 'A',
      stream: 'Social Science',
      label: 'Grade 11 — Social Science — Section A',
      academicYear,
      academicYearEc: academicYear,
      capacity: 40,
      updatedAt: now,
    },
    {
      id: 'G12-NAT-A',
      grade: 12,
      section: 'A',
      stream: 'Natural Science',
      label: 'Grade 12 — Natural Science — Section A',
      academicYear,
      academicYearEc: academicYear,
      capacity: 40,
      updatedAt: now,
    },
    {
      id: 'G12-SOC-A',
      grade: 12,
      section: 'A',
      stream: 'Social Science',
      label: 'Grade 12 — Social Science — Section A',
      academicYear,
      academicYearEc: academicYear,
      capacity: 40,
      updatedAt: now,
    },
  ];
}

export function buildDefaultSubjects(): Subject[] {
  const now = new Date().toISOString();
  return [
    {id: 'MATH', code: 'MTH', name: 'Mathematics', applicableScopes: ['Grade 9', 'Grade 10', 'Grade 11 Natural', 'Grade 11 Social', 'Grade 12 Natural', 'Grade 12 Social'], grades: [9, 10, 11, 12], stream: 'All', weeklyPeriods: 5, updatedAt: now},
    {id: 'ENG', code: 'ENG', name: 'English', applicableScopes: ['Grade 9', 'Grade 10', 'Grade 11 Natural', 'Grade 11 Social', 'Grade 12 Natural', 'Grade 12 Social'], grades: [9, 10, 11, 12], stream: 'All', weeklyPeriods: 5, updatedAt: now},
    {id: 'AFO', code: 'AFO', name: 'Afaan Oromoo', applicableScopes: ['Grade 9', 'Grade 10', 'Grade 11 Natural', 'Grade 11 Social', 'Grade 12 Natural', 'Grade 12 Social'], grades: [9, 10, 11, 12], stream: 'All', weeklyPeriods: 4, updatedAt: now},
    {id: 'AMH', code: 'AMH', name: 'Amharic', applicableScopes: ['Grade 9', 'Grade 10'], grades: [9, 10], stream: 'All', weeklyPeriods: 3, updatedAt: now},
    {id: 'PHY', code: 'PHY', name: 'Physics', applicableScopes: ['Grade 9', 'Grade 10', 'Grade 11 Natural', 'Grade 12 Natural'], grades: [9, 10, 11, 12], stream: 'Natural Science', weeklyPeriods: 4, updatedAt: now},
    {id: 'CHEM', code: 'CHM', name: 'Chemistry', applicableScopes: ['Grade 9', 'Grade 10', 'Grade 11 Natural', 'Grade 12 Natural'], grades: [9, 10, 11, 12], stream: 'Natural Science', weeklyPeriods: 4, updatedAt: now},
    {id: 'BIO', code: 'BIO', name: 'Biology', applicableScopes: ['Grade 9', 'Grade 10', 'Grade 11 Natural', 'Grade 12 Natural'], grades: [9, 10, 11, 12], stream: 'Natural Science', weeklyPeriods: 4, updatedAt: now},
    {id: 'HIST', code: 'HIS', name: 'History', applicableScopes: ['Grade 9', 'Grade 10', 'Grade 11 Social', 'Grade 12 Social'], grades: [9, 10, 11, 12], stream: 'Social Science', weeklyPeriods: 3, updatedAt: now},
    {id: 'GEO', code: 'GEO', name: 'Geography', applicableScopes: ['Grade 9', 'Grade 10', 'Grade 11 Social', 'Grade 12 Social'], grades: [9, 10, 11, 12], stream: 'Social Science', weeklyPeriods: 3, updatedAt: now},
    {id: 'ECON', code: 'ECO', name: 'Economics', applicableScopes: ['Grade 11 Social', 'Grade 12 Social'], grades: [11, 12], stream: 'Social Science', weeklyPeriods: 4, updatedAt: now},
    {id: 'CIV', code: 'CIV', name: 'Citizenship', applicableScopes: ['Grade 9', 'Grade 10', 'Grade 11 Natural', 'Grade 11 Social', 'Grade 12 Natural', 'Grade 12 Social'], grades: [9, 10, 11, 12], stream: 'All', weeklyPeriods: 2, updatedAt: now},
    {id: 'ICT', code: 'ICT', name: 'ICT', applicableScopes: ['Grade 9', 'Grade 10', 'Grade 11 Natural', 'Grade 11 Social', 'Grade 12 Natural', 'Grade 12 Social'], grades: [9, 10, 11, 12], stream: 'All', weeklyPeriods: 2, updatedAt: now},
  ];
}

export function buildDefaultSettings(deviceId: string): SchoolSettings {
  return {
    schoolName: 'Biftu Bari Secondary School',
    locationLine: 'Kore Woreda • West Arsi Zone, Oromia',
    regionLine: 'Oromia Education Bureau, Ethiopia',
    schoolPhone: '',
    academicYear: '2019',
    activeSemester: 'S1',
    calendarDisplayMode: 'dual',
    passMark: 50,
    studentSortMode: 'newest',
    teacherSortMode: 'az',
    theme: 'blue-white',
    autoLockMinutes: 15,
    nextStudentSeq: 1,
    nextTeacherSeq: 1,
    lockedSemesters: {},
    directorName: 'Gadisa Tadesse',
    directorTitle: 'School Director',
    deviceId,
    cloudSync: getDefaultCloudSyncConfig(),
    media: {
      schoolLogo: SCHOOL_CREST_URL,
      schoolStamp: '',
      directorStamp: '',
      directorSignature: '',
      includeDirectorStampOnCardBack: false,
    },
  };
}

export function buildDemoSeedData(deviceId: string): Pick<
  SchoolDatabaseSnapshot,
  | 'students'
  | 'teachers'
  | 'marks'
  | 'attendance'
  | 'timetable'
  | 'directorLogs'
  | 'schoolYearHistory'
  | 'previousTranscripts'
> & {nextStudentSeq: number; nextTeacherSeq: number} {
  const now = new Date().toISOString();
  const today = new Date().toISOString().slice(0, 10);

  const teachers: TeacherRecord[] = [
    {
      id: 'TCH-2019-0001',
      fullName: 'Abarraa Bultii',
      gender: 'Male',
      assignedRole: 'Mathematics Department Head',
      subjects: ['MATH', 'ICT'],
      assignedFolderIds: ['G9-A', 'G10-A', 'G11-NAT-A', 'G12-NAT-A'],
      homeroomFolderId: 'G9-A',
      weeklyPeriods: 20,
      academicYear: '2019',
      registrationStatus: 'Active',
      cardStatus: 'Active',
      phone: '0911204411',
      qualification: 'B.Sc. Mathematics',
      createdAt: now,
      updatedAt: now,
      deviceId,
    },
    {
      id: 'TCH-2019-0002',
      fullName: 'Caaltuu Dhaabaa',
      gender: 'Female',
      assignedRole: 'English & Afaan Oromoo Instructor',
      subjects: ['ENG', 'AFO'],
      assignedFolderIds: ['G9-A', 'G10-A', 'G11-SOC-A'],
      homeroomFolderId: 'G10-A',
      weeklyPeriods: 18,
      academicYear: '2019',
      registrationStatus: 'Active',
      cardStatus: 'Active',
      phone: '0912338890',
      qualification: 'B.Ed. Language Studies',
      createdAt: now,
      updatedAt: now,
      deviceId,
    },
    {
      id: 'TCH-2019-0003',
      fullName: 'Boonaa Qana’aa',
      gender: 'Male',
      assignedRole: 'Natural Science Lead',
      subjects: ['PHY', 'CHEM', 'BIO'],
      assignedFolderIds: ['G11-NAT-A', 'G12-NAT-A'],
      homeroomFolderId: 'G11-NAT-A',
      weeklyPeriods: 22,
      academicYear: '2019',
      registrationStatus: 'Active',
      cardStatus: 'Active',
      phone: '0913441122',
      qualification: 'M.Sc. Physics',
      createdAt: now,
      updatedAt: now,
      deviceId,
    },
    {
      id: 'TCH-2019-0004',
      fullName: 'Leelloo Tolaa',
      gender: 'Female',
      assignedRole: 'Social Science & Citizenship',
      subjects: ['HIST', 'GEO', 'ECON', 'CIV'],
      assignedFolderIds: ['G11-SOC-A', 'G12-SOC-A'],
      homeroomFolderId: 'G12-SOC-A',
      weeklyPeriods: 16,
      academicYear: '2019',
      registrationStatus: 'Active',
      cardStatus: 'Active',
      phone: '0914775500',
      qualification: 'B.A. Geography & History',
      createdAt: now,
      updatedAt: now,
      deviceId,
    },
  ];

  const rawStudents: Array<
    [
      string,
      'Male' | 'Female',
      number,
      string,
      'General' | 'Natural Science' | 'Social Science',
      string,
      'Active' | 'Transferred' | 'Withdrawn',
      'Active' | 'Revoked',
      boolean,
    ]
  > = [
    ['Obsaa Lataa', 'Male', 9, 'A', 'General', 'G9-A', 'Active', 'Active', true],
    ['Meti Gammachuu', 'Female', 9, 'A', 'General', 'G9-A', 'Active', 'Active', false],
    ['Feyeraa Taddasaa', 'Male', 9, 'A', 'General', 'G9-A', 'Active', 'Active', false],
    ['Bontuu Kadir', 'Female', 10, 'A', 'General', 'G10-A', 'Active', 'Active', true],
    ['Daawit Bekele', 'Male', 10, 'A', 'General', 'G10-A', 'Transferred', 'Revoked', false],
    ['Hawii Tsegaye', 'Female', 10, 'A', 'General', 'G10-A', 'Active', 'Active', false],
    ['Kumsaa Hordofaa', 'Male', 11, 'A', 'Natural Science', 'G11-NAT-A', 'Active', 'Active', true],
    ['Chaltuu Mosisa', 'Female', 11, 'A', 'Natural Science', 'G11-NAT-A', 'Active', 'Active', false],
    ['Galaan Fufaa', 'Male', 11, 'A', 'Social Science', 'G11-SOC-A', 'Active', 'Active', true],
    ['Dinqii Bacha', 'Female', 11, 'A', 'Social Science', 'G11-SOC-A', 'Active', 'Active', false],
    ['Biqilaa Girmay', 'Male', 12, 'A', 'Natural Science', 'G12-NAT-A', 'Active', 'Active', true],
    ['Ayyaantuu Robaa', 'Female', 12, 'A', 'Natural Science', 'G12-NAT-A', 'Active', 'Active', false],
    ['Qajeelaa Mergaa', 'Male', 12, 'A', 'Social Science', 'G12-SOC-A', 'Active', 'Active', true],
    ['Shukrii Huseen', 'Female', 12, 'A', 'Social Science', 'G12-SOC-A', 'Active', 'Active', false],
  ];

  const students: StudentRecord[] = rawStudents.map((item, idx) => {
    const seq = String(idx + 1).padStart(4, '0');
    const createdAt = new Date(Date.now() - (rawStudents.length - idx) * 60000).toISOString();
    return {
      id: `ENR-2019-${seq}`,
      fullName: item[0],
      gender: item[1],
      dateOfBirth: `${2012 - (item[2] - 9)}-04-12`,
      grade: item[2],
      section: item[3],
      stream: item[4],
      folderId: item[5],
      academicYear: '2019',
      registrationStatus: item[6],
      cardStatus: item[7],
      isMonitor: item[8],
      guardianName: `Parent of ${item[0].split(' ')[0]}`,
      motherName: idx % 3 === 0 ? '' : 'Ayelech Tadesse',
      phone: idx % 5 === 0 ? '' : `091${idx % 10}10${seq}`,
      emergencyPhone: `092210${seq}`,
      address: 'Oromia, West Arsi Zone, Kore Woreda, Kore Town, 01 Kebele',
      addressParts: {
        region: 'Oromia',
        zone: 'West Arsi Zone',
        woreda: 'Kore Woreda',
        town: 'Kore Town',
        kebele: '01 Kebele',
      },
      origin: {
        region: 'Oromia',
        zone: 'West Arsi Zone',
        woreda: 'Kore Woreda',
        town: 'Kore Town',
        kebele: '01 Kebele',
        previousSchoolName: item[2] === 9 ? 'Kore Elementary School' : 'Biftu Bari Secondary School',
        lastGradeCompleted: String(item[2] - 1),
        previousStream: item[2] >= 12 ? item[4] : 'General',
      },
      fin: `80200100${seq}`,
      fan: `501002003000${seq}`,
      previousTranscripts: {
        general: [
          {
            id: `EXT-${idx}-G8`,
            academicYearEc: String(2019 - (item[2] - 8)),
            grade: 8,
            schoolName: 'Kore Primary School',
            average: 78 + (idx % 15),
          },
        ],
        naturalScience: [],
        socialScience: [],
      },
      schoolYearHistory: {},
      enrolledAt: '2026-09-14',
      createdAt,
      updatedAt: now,
      deviceId,
    };
  });

  const marks: MarkRecord[] = [];
  const sampleSubjectsByStream: Record<string, string[]> = {
    General: ['MATH', 'ENG', 'AFO', 'CIV', 'ICT'],
    'Natural Science': ['MATH', 'ENG', 'PHY', 'CHEM', 'BIO'],
    'Social Science': ['MATH', 'ENG', 'HIST', 'GEO', 'ECON'],
  };

  students.forEach((st, sIdx) => {
    const subjs = sampleSubjectsByStream[st.stream] || ['MATH', 'ENG'];
    subjs.forEach((subId, j) => {
      // Make one student intentionally below passMark (50) so rollover Repeating state is immediately demonstrable
      const baseLow = sIdx === 2;
      const continuous = baseLow ? 16 : 24 + ((sIdx * 5 + j * 3) % 15);
      const midterm = baseLow ? 8 : 11 + ((sIdx * 3 + j * 2) % 9);
      const finalExam = baseLow ? 18 : 22 + ((sIdx * 4 + j * 5) % 17);
      marks.push({
        id: `2019_S1_${st.id}_${subId}`,
        studentId: st.id,
        folderId: st.folderId,
        subjectId: subId,
        academicYear: '2019',
        semester: 'S1',
        continuous,
        midterm,
        finalExam,
        total: continuous + midterm + finalExam,
        locked: false,
        updatedBy: 'Admin',
        updatedAt: now,
        deviceId,
      });
    });
  });

  const attendance: AttendanceRecord[] = students.map((st, idx) => ({
    id: `${today}_${st.folderId}_homeroom_${st.id}`,
    date: today,
    folderId: st.folderId,
    subjectId: 'homeroom',
    studentId: st.id,
    status:
      idx === 4 ? 'Excused' : idx % 7 === 0 ? 'Late' : idx % 11 === 0 ? 'Absent' : 'Present',
    note: idx === 4 ? 'Transfer clearance in progress' : undefined,
    recordedBy: 'Admin',
    updatedAt: now,
    deviceId,
  }));

  const timetable: TimetableSlot[] = [
    {id: 'G9-A_Mon_1', folderId: 'G9-A', day: 'Mon', period: 1, subjectId: 'MATH', teacherId: 'TCH-2019-0001', updatedAt: now, deviceId},
    {id: 'G9-A_Mon_2', folderId: 'G9-A', day: 'Mon', period: 2, subjectId: 'ENG', teacherId: 'TCH-2019-0002', updatedAt: now, deviceId},
    {id: 'G10-A_Tue_1', folderId: 'G10-A', day: 'Tue', period: 1, subjectId: 'AFO', teacherId: 'TCH-2019-0002', updatedAt: now, deviceId},
    {id: 'G11-NAT-A_Mon_1', folderId: 'G11-NAT-A', day: 'Mon', period: 1, subjectId: 'PHY', teacherId: 'TCH-2019-0003', updatedAt: now, deviceId},
    {id: 'G12-NAT-A_Wed_1', folderId: 'G12-NAT-A', day: 'Wed', period: 1, subjectId: 'CHEM', teacherId: 'TCH-2019-0003', updatedAt: now, deviceId},
    {id: 'G11-SOC-A_Thu_1', folderId: 'G11-SOC-A', day: 'Thu', period: 1, subjectId: 'ECON', teacherId: 'TCH-2019-0004', updatedAt: now, deviceId},
    {id: 'G12-SOC-A_Fri_2', folderId: 'G12-SOC-A', day: 'Fri', period: 2, subjectId: 'HIST', teacherId: 'TCH-2019-0004', updatedAt: now, deviceId},
  ];

  const directorLogs: DirectorLog[] = [
    {
      id: 'LOG-2019-001',
      date: today,
      category: 'Approval',
      title: 'Semester 1 Continuous Assessment Schedule Approved',
      details: 'All department heads confirmed assessment submission deadlines for Grades 9–12.',
      status: 'Approved',
      createdBy: 'Gadisa Tadesse',
      updatedAt: now,
      deviceId,
    },
    {
      id: 'LOG-2019-002',
      date: today,
      category: 'Transfer',
      title: 'Outgoing Transfer Clearance: Daawit Bekele',
      details: 'ID card revoked automatically after transfer clearance to Arsi Negele Secondary School.',
      relatedPersonId: 'ENR-2019-0005',
      status: 'Closed',
      createdBy: 'Admin',
      updatedAt: now,
      deviceId,
    },
  ];

  return {
    students,
    teachers,
    marks,
    attendance,
    timetable,
    directorLogs,
    schoolYearHistory: [
      {
        id: 'YH-2019-01',
        academicYear: '2019',
        event: 'Academic Year 2019 E.C. Opened (Semester 1 Active)',
        date: '2026-09-14',
        actor: 'Director Office',
      },
    ],
    previousTranscripts: [
      {
        id: 'TR-2018-ENR-2019-0011',
        studentId: 'ENR-2019-0011',
        academicYear: '2018',
        grade: 11,
        stream: 'Natural Science',
        schoolName: 'Biftu Bari Secondary School',
        semesterAverage: 86.4,
        rank: 2,
        decision: 'Promoted',
      },
    ],
    nextStudentSeq: students.length + 1,
    nextTeacherSeq: teachers.length + 1,
  };
}
