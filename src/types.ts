export interface ClassGroup {
  id: string;
  name: string;
}

export type SendAudience = 'parent' | 'student' | 'both';
export type RecipientRole = 'mom' | 'dad' | 'student';

export interface Student {
  id: string;
  classId: string;
  studentNumber?: number; // Optional fixed attendance number (출석번호)
  name: string;
  studentPhone?: string;
  momPhone: string;
  dadPhone: string;
  memo?: string;
}

export interface MessageTemplate {
  id: string;
  title: string;
  body: string;
  audience?: SendAudience; // defaults to 'parent' for backward compatibility
}

export interface GatewaySettings {
  simNumber: 0 | 1 | 2; // 0 = default SIM, 1 = SIM 1, 2 = SIM 2
  delayMs: number; // Sequential send delay in ms (default 1500)
  teacherSignature: string; // Optional signature or school/class prefix
}

export interface SendLogEntry {
  id: string;
  timestamp: string; // ISO string
  dateKey: string; // YYYY-MM-DD (local date)
  studentId: string;
  studentName: string;
  className: string;
  parentRole: RecipientRole;
  phone: string;
  templateTitle: string;
  message: string;
  status: 'success' | 'failed';
  error?: string;
}

export interface CollectionItem {
  id: string;
  classId: string;
  title: string;
  deadline?: string;
  targetIds?: string[]; // undefined = 전체 학생 대상, string[] = 일부 대상 학생 ID 목록
  submittedIds: string[];
  memos: Record<string, string>;
  createdAt: string;
}

export interface AppDataBackup {
  version: 1;
  exportedAt: string;
  classes: ClassGroup[];
  students: Student[];
  templates: MessageTemplate[];
  settings: GatewaySettings;
  logs: SendLogEntry[];
  collections?: CollectionItem[];
}

export type TabKey = 'send' | 'checklist' | 'students' | 'templates' | 'history' | 'settings';
