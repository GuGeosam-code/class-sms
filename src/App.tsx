import { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ClipboardCheck,
  History,
  Send,
  Settings,
} from 'lucide-react';
import type {
  ClassGroup,
  CollectionItem,
  GatewaySettings,
  MessageTemplate,
  SendAudience,
  SendLogEntry,
  Student,
  TabKey,
} from './types';
import {
  cleanStudentDisplayName,
  createId,
  deduplicateClassStudents,
  exportBackup,
  loadClasses,
  loadCollections,
  loadLogs,
  loadSettings,
  loadStudents,
  loadTemplates,
  parseBackup,
  saveClasses,
  saveCollections,
  saveLogs,
  saveSettings,
  saveStudents,
  saveTemplates,
} from './lib/storage';
import { consumeNativeDeepLink } from './lib/sms';
import {
  matchStudentsByNumsAndNames,
  parseClassSmsDeepLink,
  type SheetStudentEntry,
} from './lib/attendanceSync';
import SendTab, { type SendPrefillRequest } from './components/SendTab';
import ChecklistTab from './components/ChecklistTab';
import StudentsTab from './components/StudentsTab';
import TemplatesTab from './components/TemplatesTab';
import HistoryTab from './components/HistoryTab';
import SettingsTab from './components/SettingsTab';
import { useKeyboardOpen } from './lib/useKeyboardOpen';

const TABS: Array<{
  key: 'send' | 'checklist' | 'history' | 'settings';
  label: string;
  icon: typeof Send;
}> = [
  { key: 'send', label: '발송', icon: Send },
  { key: 'checklist', label: '수합체크', icon: ClipboardCheck },
  { key: 'history', label: '기록', icon: History },
  { key: 'settings', label: '설정', icon: Settings },
];

function formatHeaderDate(compact = false): string {
  const d = new Date();
  const days = ['일', '월', '화', '수', '목', '금', '토'];
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  if (compact) return `${m}.${day}(${days[d.getDay()]})`;
  return `${y}.${m}.${day} (${days[d.getDay()]})`;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('send');
  const [audience, setAudience] = useState<SendAudience>('student');
  const [sendBothParents, setSendBothParents] = useState<boolean>(false);
  const [historySearch, setHistorySearch] = useState<string>('');
  const [sendPrefill, setSendPrefill] = useState<SendPrefillRequest | null>(null);

  const [classes, setClasses] = useState<ClassGroup[]>(() => loadClasses());
  const [activeClassId, setActiveClassId] = useState<string>(
    () => loadClasses()[0]?.id || 'class-1',
  );
  const [students, setStudents] = useState<Student[]>(() => loadStudents());
  const [templates, setTemplates] = useState<MessageTemplate[]>(() => loadTemplates());
  const [settings, setSettings] = useState<GatewaySettings>(() => loadSettings());
  const [logs, setLogs] = useState<SendLogEntry[]>(() => loadLogs());
  const [collections, setCollections] = useState<CollectionItem[]>(() => loadCollections());
  const keyboardOpen = useKeyboardOpen();

  const studentsRef = useRef(students);
  const activeClassIdRef = useRef(activeClassId);
  const audienceRef = useRef(audience);
  studentsRef.current = students;
  activeClassIdRef.current = activeClassId;
  audienceRef.current = audience;

  useEffect(() => saveClasses(classes), [classes]);
  useEffect(() => saveStudents(students), [students]);
  useEffect(() => saveTemplates(templates), [templates]);
  useEffect(() => saveSettings(settings), [settings]);
  useEffect(() => saveLogs(logs), [logs]);
  useEffect(() => saveCollections(collections), [collections]);

  // Handle incoming deep links (방법 A: classsms://send?nums=1,5&status=tardy&audience=parent)
  useEffect(() => {
    const processDeepLink = (rawUrl: string) => {
      const parsed = parseClassSmsDeepLink(rawUrl);
      if (!parsed) return;

      const classStudents = studentsRef.current.filter(
        (s) => s.classId === activeClassIdRef.current,
      );
      const matched = matchStudentsByNumsAndNames(
        classStudents,
        parsed.nums,
        parsed.names,
      );
      const targetAudience = parsed.audience || audienceRef.current;

      const studentNotes: Record<string, string> = {};
      if (parsed.sharedNote) {
        for (const s of matched) {
          studentNotes[s.id] = parsed.sharedNote;
        }
      }

      setAudience(targetAudience);
      setSendPrefill({
        audience: targetAudience,
        studentIds: matched.map((s) => s.id),
        customBody: parsed.customBody,
        templateKeyword: parsed.templateKeyword,
        studentNotes: Object.keys(studentNotes).length > 0 ? studentNotes : undefined,
        bannerLabel: parsed.bannerLabel,
        nonce: Date.now(),
      });
      setActiveTab('send');
    };

    const win = window as Window & { __handleDeepLink?: (url: string) => void };
    win.__handleDeepLink = processDeepLink;

    consumeNativeDeepLink().then((pending) => {
      if (pending) processDeepLink(pending);
    });

    return () => {
      delete win.__handleDeepLink;
    };
  }, []);

  // Register Android hardware/gesture Back button handler
  useEffect(() => {
    const win = window as Window & { __handleAndroidBack?: () => 'handled' | 'exit' };
    win.__handleAndroidBack = () => {
      // 1. Give any open modal a chance to close first
      const ev = new CustomEvent('app-back', { cancelable: true });
      window.dispatchEvent(ev);
      if (ev.defaultPrevented) {
        return 'handled';
      }
      // 2. Navigate back from Settings sub-pages
      if (activeTab === 'students' || activeTab === 'templates') {
        setActiveTab('settings');
        return 'handled';
      }
      // 3. Navigate back to primary Send tab from other tabs
      if (activeTab !== 'send') {
        setActiveTab('send');
        return 'handled';
      }
      return 'exit';
    };
    return () => {
      delete win.__handleAndroidBack;
    };
  }, [activeTab]);

  const handleAddLog = (entry: SendLogEntry) => {
    setLogs((prev) => [entry, ...prev]);
  };

  const handleExportBackup = () =>
    exportBackup({ classes, students, templates, settings, logs, collections });

  const handleImportBackup = (raw: string) => {
    const restored = parseBackup(raw);
    setClasses(restored.classes);
    setActiveClassId(restored.classes[0]?.id || 'class-1');
    setStudents(restored.students);
    setTemplates(restored.templates);
    setSettings(restored.settings);
    setLogs(restored.logs);
    if (Array.isArray(restored.collections)) {
      setCollections(restored.collections);
    }
  };

  const accentText =
    activeTab === 'send' && audience === 'student'
      ? 'text-[#1F513F]'
      : activeTab === 'send' && audience === 'both'
        ? 'text-[#1F1D1A]'
        : activeTab === 'checklist'
          ? 'text-[#1F513F]'
          : 'text-[#B45309]';

  const isSettingsSubPage = activeTab === 'students' || activeTab === 'templates';

  return (
    <div className="mx-auto flex min-h-dvh max-w-lg flex-col overflow-x-hidden bg-[#F7F3EB] text-[#1F1D1A]">
      {/* Minimal Stationery Top Bar */}
      <header className="sticky top-0 z-20 border-b border-[#E5DEC9] bg-[#F7F3EB]/95 px-4 py-2.5 backdrop-blur-sm">
        {activeTab === 'send' || activeTab === 'checklist' ? (
          <div className="flex items-center justify-between gap-2 text-xs">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span className="shrink-0 font-mono tabular-nums text-[#78716C]">
                {formatHeaderDate(true)}
              </span>
              <div className="no-scrollbar flex min-w-0 items-center gap-1 overflow-x-auto">
                {classes.map((cls) => {
                  const active = cls.id === activeClassId;
                  return (
                    <button
                      key={cls.id}
                      type="button"
                      onClick={() => setActiveClassId(cls.id)}
                      className={`shrink-0 rounded px-2 py-0.5 text-xs transition ${
                        active
                          ? 'bg-[#1F1D1A] font-bold text-[#F7F3EB]'
                          : 'border border-[#DDD4BF] bg-transparent font-medium text-[#78716C] hover:text-[#1F1D1A]'
                      }`}
                    >
                      {cls.name}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2.5">
              {activeTab === 'send' ? (
                audience === 'parent' ? (
                  <button
                    type="button"
                    onClick={() => setSendBothParents((v) => !v)}
                    className="font-bold text-[#9A3412] underline underline-offset-4 transition hover:opacity-80"
                  >
                    {sendBothParents ? '모·부 모두' : '대표 1인'}
                  </button>
                ) : audience === 'both' ? (
                  <button
                    type="button"
                    onClick={() => setSendBothParents((v) => !v)}
                    className="font-bold text-[#1F1D1A] underline underline-offset-4 transition hover:opacity-80"
                  >
                    {sendBothParents ? '본인·모·부' : '본인+대표'}
                  </button>
                ) : (
                  <span className="font-bold text-[#1F513F]">학생 본인</span>
                )
              ) : (
                <span className="font-bold text-[#1F513F]">수합체크</span>
              )}

              <button
                type="button"
                onClick={() => setActiveTab('settings')}
                title="폰 직접 발송"
                className="inline-flex items-center gap-1 font-semibold text-[#1F513F] transition hover:opacity-80"
              >
                <span className="inline-block h-2 w-2 rounded-full bg-[#1F513F]" />
              </button>
            </div>
          </div>
        ) : isSettingsSubPage ? (
          <div className="flex items-center justify-between text-xs">
            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className="inline-flex items-center gap-1 font-bold text-[#1F1D1A] hover:opacity-75"
            >
              <ChevronLeft className="h-4 w-4" />
              설정으로
            </button>
            <span className="font-bold text-[#57534E]">
              {activeTab === 'students' ? '반 · 학생 명단 관리' : '문구 템플릿 관리'}
            </span>
            <span className="w-12" />
          </div>
        ) : (
          <div className="flex items-center justify-between text-xs">
            <span className="font-mono tabular-nums text-[#78716C]">{formatHeaderDate()}</span>
            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className="inline-flex items-center gap-1.5 font-semibold text-[#1F513F] transition hover:opacity-80"
            >
              <span className="inline-block h-1.5 w-1.5 rounded-full bg-[#1F513F]" />
              폰 직접 발송
            </button>
          </div>
        )}
      </header>

      {/* Main Content */}
      <main className="min-w-0 flex-1 px-4 pt-3">
        {activeTab === 'send' && (
          <SendTab
            audience={audience}
            onChangeAudience={setAudience}
            sendBothParents={sendBothParents}
            classes={classes}
            activeClassId={activeClassId}
            students={students}
            onUpdateStudent={(updated) =>
              setStudents((prev) =>
                prev.map((s) => (s.id === updated.id ? updated : s)),
              )
            }
            templates={templates}
            onAddTemplate={(tpl) => setTemplates((prev) => [...prev, tpl])}
            onReorderTemplates={(targetAudience, fromId, toId) => {
              if (fromId === toId) return;
              setTemplates((prev) => {
                const isTarget = (t: MessageTemplate) =>
                  targetAudience === 'student'
                    ? t.audience === 'student'
                    : (t.audience || 'parent') === 'parent';
                const group = prev.filter(isTarget);
                const others = prev.filter((t) => !isTarget(t));
                const fromIdx = group.findIndex((t) => t.id === fromId);
                const toIdx = group.findIndex((t) => t.id === toId);
                if (fromIdx < 0 || toIdx < 0) return prev;
                const nextGroup = [...group];
                const [moved] = nextGroup.splice(fromIdx, 1);
                nextGroup.splice(toIdx, 0, moved);
                return [...others, ...nextGroup];
              });
            }}
            prefillRequest={sendPrefill}
            onClearPrefill={() => setSendPrefill(null)}
            settings={settings}
            logs={logs}
            onAddLog={handleAddLog}
            onGoToStudents={() => setActiveTab('students')}
            onGoToSettings={() => setActiveTab('settings')}
            onViewStudentHistory={(studentName) => {
              setHistorySearch(studentName);
              setActiveTab('history');
            }}
          />
        )}

        {activeTab === 'checklist' && (
          <ChecklistTab
            classes={classes}
            activeClassId={activeClassId}
            students={students}
            collections={collections}
            onChangeCollections={setCollections}
            onGoToStudents={() => setActiveTab('students')}
            onSendUnsubmitted={({ audience: targetAudience, studentIds, customBody }) => {
              setAudience(targetAudience);
              setSendPrefill({
                audience: targetAudience,
                studentIds,
                customBody,
                nonce: Date.now(),
              });
              setActiveTab('send');
            }}
          />
        )}

        {activeTab === 'students' && (
          <StudentsTab
            classes={classes}
            activeClassId={activeClassId}
            onSelectClass={setActiveClassId}
            onChangeClasses={setClasses}
            students={students}
            onChangeStudents={setStudents}
          />
        )}

        {activeTab === 'templates' && (
          <TemplatesTab
            templates={templates}
            teacherSignature={settings.teacherSignature}
            onChangeTemplates={setTemplates}
          />
        )}

        {activeTab === 'history' && (
          <HistoryTab
            logs={logs}
            settings={settings}
            initialSearch={historySearch}
            onClearInitialSearch={() => setHistorySearch('')}
            onAddLog={handleAddLog}
            onClearLogs={() => setLogs([])}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsTab
            settings={settings}
            classCount={classes.length}
            studentCount={students.length}
            templateCount={templates.length}
            onManageStudents={() => setActiveTab('students')}
            onManageTemplates={() => setActiveTab('templates')}
            onImportSheetStudents={(entries: SheetStudentEntry[]) => {
              let added = 0;
              let updated = 0;
              setStudents((prev) => {
                const next = deduplicateClassStudents(prev);
                for (const entry of entries) {
                  const cleanName = cleanStudentDisplayName(entry.name) || entry.name.trim();
                  const idx = next.findIndex(
                    (s) =>
                      s.classId === activeClassId &&
                      (cleanStudentDisplayName(s.name) || s.name.trim()) === cleanName,
                  );
                  if (idx >= 0) {
                    next[idx] = {
                      ...next[idx],
                      name: cleanName,
                      studentNumber: entry.studentNumber,
                    };
                    updated += 1;
                  } else {
                    next.push({
                      id: createId('stu'),
                      classId: activeClassId,
                      studentNumber: entry.studentNumber,
                      name: cleanName,
                      studentPhone: '',
                      momPhone: '',
                      dadPhone: '',
                    });
                    added += 1;
                  }
                }
                return deduplicateClassStudents(next);
              });
              return { added, updated };
            }}
            onChangeSettings={setSettings}
            onExportBackup={handleExportBackup}
            onImportBackup={handleImportBackup}
          />
        )}
      </main>

      {/* 4-Tab Stationery Bottom Navigation (hidden while soft keyboard is open) */}
      {!keyboardOpen && (
        <nav className="fixed right-0 bottom-0 left-0 z-30 mx-auto max-w-lg border-t border-[#E5DEC9] bg-[#F7F3EB]/95 backdrop-blur-sm">
          <div className="grid grid-cols-4">
            {TABS.map(({ key, label, icon: Icon }) => {
              const active =
                activeTab === key || (key === 'settings' && isSettingsSubPage);
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setActiveTab(key)}
                  className={`flex flex-col items-center justify-center gap-0.5 py-2.5 text-xs transition ${
                    active
                      ? `font-bold ${accentText}`
                      : 'font-medium text-[#78716C] hover:text-[#1F1D1A]'
                  }`}
                >
                  <Icon className={`h-4 w-4 ${active ? 'stroke-[2.3]' : 'stroke-[1.7]'}`} />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
}
