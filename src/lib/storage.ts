import type {
  AppDataBackup,
  ClassGroup,
  CollectionItem,
  GatewaySettings,
  MessageTemplate,
  SendLogEntry,
  Student,
} from '../types';

const STORAGE_KEYS = {
  classes: 'psms_classes_v1',
  students: 'psms_students_v1',
  templates: 'psms_templates_v1',
  settings: 'psms_settings_v1',
  logs: 'psms_logs_v1',
  collections: 'psms_collections_v1',
} as const;

export const DEFAULT_CLASSES: ClassGroup[] = [
  { id: 'class-1', name: '1반' },
];

export const DEFAULT_PARENT_TEMPLATES: MessageTemplate[] = [
  {
    id: 'tpl-late',
    audience: 'parent',
    title: '지각 안내',
    body: '안녕하세요, {이름} 학생 학부모님. {날짜} 현재({시간}) {이름} 학생이 아직 등교(등원)하지 않아 확인차 연락드립니다.',
  },
  {
    id: 'tpl-absent',
    audience: 'parent',
    title: '결석 확인',
    body: '안녕하세요, {이름} 학생 학부모님. 오늘({날짜}) {이름} 학생이 출석하지 않아 안전 확인차 문자드립니다. 회신 부탁드립니다.',
  },
  {
    id: 'tpl-early',
    audience: 'parent',
    title: '조퇴 안내',
    body: '안녕하세요, {이름} 학생 학부모님. {이름} 학생이 {시간}경 조퇴하여 귀가합니다. 귀가 확인 부탁드립니다.',
  },
  {
    id: 'tpl-homework',
    audience: 'parent',
    title: '과제 미제출',
    body: '안녕하세요, {이름} 학생 학부모님. 오늘({날짜}) {이름} 학생의 과제가 미제출되어 안내드립니다. 가정에서 확인 부탁드립니다.',
  },
  {
    id: 'tpl-dismiss',
    audience: 'parent',
    title: '하교·하원 안내',
    body: '안녕하세요, {이름} 학생 학부모님. {이름} 학생이 오늘 수업을 마치고 {시간}에 하원하였습니다.',
  },
];

export const DEFAULT_STUDENT_TEMPLATES: MessageTemplate[] = [
  {
    id: 'tpl-stu-phone',
    audience: 'student',
    title: '핸드폰 제출',
    body: '{호칭}, 지금 바로 교무실로 핸드폰 제출해.',
  },
  {
    id: 'tpl-stu-office',
    audience: 'student',
    title: '교무실 호출',
    body: '{호칭}, 잠깐 얘기할 게 있으니 교무실로 와.',
  },
  {
    id: 'tpl-stu-check',
    audience: 'student',
    title: '등교·출석 확인',
    body: '{호칭}, 지금 어디야? 확인하면 바로 답장해.',
  },
  {
    id: 'tpl-stu-homework',
    audience: 'student',
    title: '과제 제출',
    body: '{호칭}, 오늘({날짜}) 과제 아직 안 냈어. 확인하고 제출해.',
  },
  {
    id: 'tpl-stu-prep',
    audience: 'student',
    title: '준비물 안내',
    body: '{호칭}, 다음 수업 준비물 잊지 말고 꼭 챙겨 와!',
  },
];

const LEGACY_STUDENT_BODIES = new Set([
  '{이름} 학생, 지금({시간}) 수업 시작했는데 어디쯤 오고 있나요? 확인 후 답장 주세요.',
  '{이름} 학생, 잠깐 얘기할 게 있으니 시간 될 때 교무실로 들러 주세요.',
  '{이름} 학생, 오늘({날짜}) 과제가 아직 제출되지 않았어요. 확인 후 제출해 주세요!',
  '{이름} 학생, 다음 수업 준비물 잊지 말고 꼭 챙겨 오세요!',
  '{이름}, 지금 바로 교무실로 핸드폰 제출해.',
  '{이름}, 잠깐 얘기할 게 있으니 교무실로 와.',
  '{이름}, 지금({시간}) 수업 시작했는데 어디야? 확인하면 바로 답장해.',
  '{이름}, 오늘({날짜}) 과제 아직 안 냈어. 확인하고 제출해.',
  '{이름}, 다음 수업 준비물 잊지 말고 꼭 챙겨 와!',
]);

export const DEFAULT_TEMPLATES: MessageTemplate[] = [
  ...DEFAULT_PARENT_TEMPLATES,
  ...DEFAULT_STUDENT_TEMPLATES,
];

export const DEFAULT_SETTINGS: GatewaySettings = {
  simNumber: 0,
  delayMs: 1500,
  teacherSignature: '',
};

/**
 * Sorts students in a class by explicit studentNumber (if any), then Korean alphabetical order.
 */
export function sortClassStudents(list: Student[]): Student[] {
  return [...list].sort((a, b) => {
    const aHas = typeof a.studentNumber === 'number' && a.studentNumber > 0;
    const bHas = typeof b.studentNumber === 'number' && b.studentNumber > 0;
    if (aHas && bHas && a.studentNumber !== b.studentNumber) {
      return a.studentNumber! - b.studentNumber!;
    }
    if (aHas !== bHas) return aHas ? -1 : 1;
    return a.name.localeCompare(b.name, 'ko');
  });
}

/**
 * Computes each student's stable attendance number for a sorted class roster.
 */
export function buildClassNumberMap(sortedClassStudents: Student[]): Map<string, number> {
  const map = new Map<string, number>();
  sortedClassStudents.forEach((stu, idx) => {
    const num =
      typeof stu.studentNumber === 'number' && stu.studentNumber > 0
        ? stu.studentNumber
        : idx + 1;
    map.set(stu.id, num);
  });
  return map;
}

export function createId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function getLocalDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatKoreanDate(date: Date = new Date()): string {
  return `${date.getMonth() + 1}월 ${date.getDate()}일`;
}

export function formatKoreanTime(date: Date = new Date()): string {
  const h = date.getHours();
  const m = String(date.getMinutes()).padStart(2, '0');
  const period = h < 12 ? '오전' : '오후';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${period} ${hour12}:${m}`;
}

const TWO_CHAR_SURNAMES = ['남궁', '제갈', '선우', '사공', '황보', '독고', '서문'];
const TRAILING_NOTE_REGEX = /\s*(\([^)]*\)|\[[^\]]*\])\s*$/;
const TRAILING_ROLE_REGEX = /[\s\-_/(]*(학생|본인|student)[\s\-_/)]*$/i;

/**
 * Cleans trailing parenthetical notes and role suffixes from a student's name.
 * e.g. "홍길동학생(동아리)" -> "홍길동"
 */
export function cleanStudentDisplayName(rawName: string): string {
  let name = rawName.trim();
  if (!name) return '';

  while (TRAILING_NOTE_REGEX.test(name)) {
    name = name.replace(TRAILING_NOTE_REGEX, '').trim();
  }
  if (TRAILING_ROLE_REGEX.test(name)) {
    const stripped = name.replace(TRAILING_ROLE_REGEX, '').trim();
    if (stripped) name = stripped;
  }
  while (TRAILING_NOTE_REGEX.test(name)) {
    name = name.replace(TRAILING_NOTE_REGEX, '').trim();
  }
  return name;
}

/**
 * Strips Korean surname and appends vocative particle 아/야 based on batchim.
 * e.g. "김영희" -> "영희야", "홍길동학생(동아리)" -> "길동아", "홍길동" -> "길동아"
 */
export function formatKoreanVocative(fullName: string): string {
  const cleaned = cleanStudentDisplayName(fullName);
  if (!cleaned) return '';

  const isKoreanOnly = /^[가-힣]+$/.test(cleaned);
  let givenName = cleaned;

  if (isKoreanOnly) {
    if (cleaned.length >= 4 && TWO_CHAR_SURNAMES.some((s) => cleaned.startsWith(s))) {
      givenName = cleaned.slice(2);
    } else if (cleaned.length >= 3) {
      givenName = cleaned.slice(1);
    }
  }

  const lastCode = givenName.charCodeAt(givenName.length - 1);
  if (lastCode >= 0xac00 && lastCode <= 0xd7a3) {
    const hasBatchim = (lastCode - 0xac00) % 28 !== 0;
    return `${givenName}${hasBatchim ? '아' : '야'}`;
  }
  return givenName;
}

export function renderTemplate(
  body: string,
  studentName: string,
  signature?: string,
  now: Date = new Date(),
  note?: string,
): string {
  const cleanName = cleanStudentDisplayName(studentName) || studentName.trim();
  const trimmedNote = note?.trim() || '';
  const hasNotePlaceholder = /\{사유\}/.test(body);

  let replaced = body
    .replace(/\{호칭\}/g, formatKoreanVocative(cleanName))
    .replace(/\{이름\}/g, cleanName)
    .replace(/\{사유\}/g, trimmedNote)
    .replace(/\{날짜\}/g, formatKoreanDate(now))
    .replace(/\{시간\}/g, formatKoreanTime(now));

  // If teacher typed a per-student note without using {사유} placeholder, append it cleanly
  if (trimmedNote && !hasNotePlaceholder) {
    replaced = `${replaced}\n(${trimmedNote})`;
  }

  const sig = signature?.trim();
  return sig ? `${replaced}\n${sig}` : replaced;
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore quota errors
  }
}

export function loadClasses(): ClassGroup[] {
  const loaded = readJson<ClassGroup[]>(STORAGE_KEYS.classes, DEFAULT_CLASSES);
  return loaded.length > 0 ? loaded : DEFAULT_CLASSES;
}

export function saveClasses(classes: ClassGroup[]): void {
  writeJson(STORAGE_KEYS.classes, classes);
}

/**
 * Merges duplicate student entries in the same class whose cleaned display names match
 * (e.g. legacy "홍길동학생(동아리)" + "홍길동" -> single "홍길동" with all phones & number preserved).
 */
export function deduplicateClassStudents(list: Student[]): Student[] {
  const byKey = new Map<string, Student>();
  const order: string[] = [];

  for (const raw of list) {
    const cleanName = cleanStudentDisplayName(raw.name) || raw.name.trim();
    const key = `${raw.classId}::${cleanName}`;
    const normalized: Student = {
      ...raw,
      name: cleanName || raw.name,
      studentPhone: raw.studentPhone || '',
      momPhone: raw.momPhone || '',
      dadPhone: raw.dadPhone || '',
    };

    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, normalized);
      order.push(key);
    } else {
      const merged: Student = {
        ...existing,
        studentNumber:
          typeof existing.studentNumber === 'number' && existing.studentNumber > 0
            ? existing.studentNumber
            : normalized.studentNumber,
        studentPhone: existing.studentPhone || normalized.studentPhone || '',
        momPhone: existing.momPhone || normalized.momPhone || '',
        dadPhone:
          existing.dadPhone ||
          normalized.dadPhone ||
          (existing.momPhone &&
          normalized.momPhone &&
          existing.momPhone !== normalized.momPhone
            ? normalized.momPhone
            : ''),
        memo: existing.memo || normalized.memo,
      };
      byKey.set(key, merged);
    }
  }

  return order.map((k) => byKey.get(k)!);
}

export function loadStudents(): Student[] {
  const loaded = readJson<Student[]>(STORAGE_KEYS.students, []);
  return deduplicateClassStudents(loaded);
}

export function saveStudents(students: Student[]): void {
  writeJson(STORAGE_KEYS.students, students);
}

export function loadTemplates(): MessageTemplate[] {
  const loaded = readJson<MessageTemplate[]>(STORAGE_KEYS.templates, DEFAULT_TEMPLATES);
  if (loaded.length === 0) return DEFAULT_TEMPLATES;

  const studentById = new Map(DEFAULT_STUDENT_TEMPLATES.map((t) => [t.id, t]));
  let migratedLegacyStudent = false;

  const normalized = loaded.map((t) => {
    const audience = t.audience === 'student' ? ('student' as const) : ('parent' as const);
    if (audience === 'student' && LEGACY_STUDENT_BODIES.has(t.body)) {
      const replacement = studentById.get(t.id);
      if (replacement) {
        migratedLegacyStudent = true;
        return replacement;
      }
    }
    return { ...t, audience };
  });

  if (migratedLegacyStudent && !normalized.some((t) => t.id === 'tpl-stu-phone')) {
    const firstStuIdx = normalized.findIndex((t) => t.audience === 'student');
    const phoneTpl = studentById.get('tpl-stu-phone');
    if (phoneTpl) {
      if (firstStuIdx >= 0) normalized.splice(firstStuIdx, 0, phoneTpl);
      else normalized.push(phoneTpl);
    }
  }

  const hasStudent = normalized.some((t) => t.audience === 'student');
  const hasParent = normalized.some((t) => t.audience === 'parent');
  return [
    ...(hasParent ? [] : DEFAULT_PARENT_TEMPLATES),
    ...normalized,
    ...(hasStudent ? [] : DEFAULT_STUDENT_TEMPLATES),
  ];
}

export function saveTemplates(templates: MessageTemplate[]): void {
  writeJson(STORAGE_KEYS.templates, templates);
}

export function loadSettings(): GatewaySettings {
  return {
    ...DEFAULT_SETTINGS,
    ...readJson<Partial<GatewaySettings>>(STORAGE_KEYS.settings, {}),
  };
}

export function saveSettings(settings: GatewaySettings): void {
  writeJson(STORAGE_KEYS.settings, settings);
}

export function loadLogs(): SendLogEntry[] {
  return readJson<SendLogEntry[]>(STORAGE_KEYS.logs, []);
}

export function saveLogs(logs: SendLogEntry[]): void {
  // Keep latest 500 logs to stay light in localStorage
  writeJson(STORAGE_KEYS.logs, logs.slice(0, 500));
}

export function loadCollections(): CollectionItem[] {
  return readJson<CollectionItem[]>(STORAGE_KEYS.collections, []);
}

export function saveCollections(collections: CollectionItem[]): void {
  writeJson(STORAGE_KEYS.collections, collections);
}

export function exportBackup(data: Omit<AppDataBackup, 'version' | 'exportedAt'>): string {
  const backup: AppDataBackup = {
    version: 1,
    exportedAt: new Date().toISOString(),
    ...data,
  };
  return JSON.stringify(backup, null, 2);
}

export function parseBackup(raw: string): AppDataBackup {
  const parsed = JSON.parse(raw) as Partial<AppDataBackup>;
  if (!parsed || !Array.isArray(parsed.classes) || !Array.isArray(parsed.students)) {
    throw new Error('올바른 백업 파일 형식이 아닙니다.');
  }
  const templates =
    Array.isArray(parsed.templates) && parsed.templates.length > 0
      ? parsed.templates.map((t) => ({
          ...t,
          audience: t.audience === 'student' ? ('student' as const) : ('parent' as const),
        }))
      : DEFAULT_TEMPLATES;

  return {
    version: 1,
    exportedAt: parsed.exportedAt || new Date().toISOString(),
    classes: parsed.classes.length > 0 ? parsed.classes : DEFAULT_CLASSES,
    students: deduplicateClassStudents(parsed.students),
    templates,
    settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) },
    logs: Array.isArray(parsed.logs) ? parsed.logs : [],
    collections: Array.isArray(parsed.collections) ? parsed.collections : [],
  };
}
