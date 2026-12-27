import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CalendarCheck,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  History,
  Loader2,
  PenLine,
  Phone,
  RefreshCw,
  Send,
  Settings2,
  Smartphone,
  Users,
  X,
} from 'lucide-react';
import type {
  ClassGroup,
  GatewaySettings,
  MessageTemplate,
  RecipientRole,
  SendAudience,
  SendLogEntry,
  Student,
} from '../types';
import {
  buildClassNumberMap,
  cleanStudentDisplayName,
  createId,
  getLocalDateKey,
  renderTemplate,
  sortClassStudents,
} from '../lib/storage';
import {
  checkNativeSmsPermission,
  dialPhoneNative,
  getSmsByteLength,
  openNativeAppSettings,
  requestNativeSmsPermission,
  sendSingleSms,
  sleep,
} from '../lib/sms';
import { formatPhoneDisplay } from '../lib/phone';
import { useKeyboardOpen } from '../lib/useKeyboardOpen';
import {
  fetchAttendanceFromGoogleSheet,
  getGoogleClientId,
  getStoredGoogleUser,
  getTemplateKeywordForCategory,
  type AttendanceCategoryKey,
  type AttendanceSyncResult,
  type SheetAttendanceEntry,
} from '../lib/attendanceSync';

export interface SendPrefillRequest {
  audience: SendAudience;
  studentIds: string[];
  customBody?: string;
  templateKeyword?: string;
  studentNotes?: Record<string, string>;
  bannerLabel?: string;
  nonce: number;
}

interface SendTabProps {
  audience: SendAudience;
  onChangeAudience: (audience: SendAudience) => void;
  sendBothParents: boolean;
  classes: ClassGroup[];
  activeClassId: string;
  students: Student[];
  onUpdateStudent: (updated: Student) => void;
  templates: MessageTemplate[];
  onAddTemplate: (template: MessageTemplate) => void;
  onReorderTemplates: (audience: SendAudience, fromId: string, toId: string) => void;
  prefillRequest?: SendPrefillRequest | null;
  onClearPrefill?: () => void;
  settings: GatewaySettings;
  logs: SendLogEntry[];
  onAddLog: (entry: SendLogEntry) => void;
  onGoToStudents: () => void;
  onGoToSettings: () => void;
  onViewStudentHistory: (studentName: string) => void;
}

const CUSTOM_TEMPLATE_ID = '__custom__';
const VARIABLES = ['{이름}', '{호칭}', '{사유}', '{날짜}', '{시간}'];

interface DispatchTarget {
  key: string;
  studentId: string;
  studentName: string;
  className: string;
  parentRole: RecipientRole;
  phone: string;
  message: string;
  status: 'pending' | 'sending' | 'success' | 'failed';
  error?: string;
}

export default function SendTab({
  audience,
  onChangeAudience,
  sendBothParents,
  classes,
  activeClassId,
  students,
  onUpdateStudent,
  templates,
  onAddTemplate,
  onReorderTemplates,
  prefillRequest,
  onClearPrefill,
  settings,
  logs,
  onAddLog,
  onGoToStudents,
  onGoToSettings,
  onViewStudentHistory,
}: SendTabProps) {
  const [selectedStudentIds, setSelectedStudentIds] = useState<string[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('');

  // Clear student selection when switching class from top header
  useEffect(() => {
    setSelectedStudentIds([]);
  }, [activeClassId]);

  // Apply handoff prefill from ChecklistTab, Deep Link, or Google Sheets attendance sync
  useEffect(() => {
    if (!prefillRequest) return;
    const targetHasPhone = (stu: Student) => {
      if (prefillRequest.audience === 'student') return Boolean(stu.studentPhone?.trim());
      if (prefillRequest.audience === 'both') {
        return Boolean(
          stu.studentPhone?.trim() || stu.momPhone?.trim() || stu.dadPhone?.trim(),
        );
      }
      return Boolean(stu.momPhone?.trim() || stu.dadPhone?.trim());
    };

    const requestedStudents = students.filter(
      (s) => s.classId === activeClassId && prefillRequest.studentIds.includes(s.id),
    );
    const validIds = requestedStudents.filter(targetHasPhone).map((s) => s.id);
    const missingNames = requestedStudents
      .filter((s) => !targetHasPhone(s))
      .map((s) => cleanStudentDisplayName(s.name) || s.name);

    const prefix = prefillRequest.bannerLabel ? `${prefillRequest.bannerLabel} · ` : '';
    if (missingNames.length > 0) {
      setPrefillNotice(
        `${prefix}${requestedStudents.length}명 중 ${validIds.length}명 선택됨 (번호 미등록: ${missingNames.join(', ')})`,
      );
    } else if (prefillRequest.bannerLabel) {
      setPrefillNotice(`${prefillRequest.bannerLabel} (${validIds.length}명 자동 선택)`);
    } else {
      setPrefillNotice(null);
    }

    if (prefillRequest.customBody) {
      setSelectedTemplateId(CUSTOM_TEMPLATE_ID);
      setLastCustomDraft((prev) => ({
        ...prev,
        [prefillRequest.audience]: prefillRequest.customBody || '',
      }));
      setDraftBody(prefillRequest.customBody);
    } else if (prefillRequest.templateKeyword) {
      const targetGroup = templates.filter((t) =>
        prefillRequest.audience === 'student'
          ? t.audience === 'student'
          : (t.audience || 'parent') === 'parent',
      );
      const matchedTpl = targetGroup.find((t) =>
        t.title.includes(prefillRequest.templateKeyword || ''),
      );
      if (matchedTpl) {
        setSelectedTemplateId(matchedTpl.id);
      }
    }

    setSelectedStudentIds(validIds);
    setSaveAsTemplate(false);
    setNewTemplateTitle('');
    setStudentNotes(prefillRequest.studentNotes || {});
    setNotesExpanded(Boolean(prefillRequest.studentNotes && Object.keys(prefillRequest.studentNotes).length > 0));
    setPreviewIdx(0);
    onClearPrefill?.();
  }, [prefillRequest, onClearPrefill, students, templates, activeClassId]);

  // Confirmation modal state
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [draftBody, setDraftBody] = useState('');
  const [lastCustomDraft, setLastCustomDraft] = useState<{
    parent: string;
    student: string;
    both: string;
  }>({
    parent: '',
    student: '',
    both: '',
  });
  const [saveAsTemplate, setSaveAsTemplate] = useState(false);
  const [newTemplateTitle, setNewTemplateTitle] = useState('');
  const [studentNotes, setStudentNotes] = useState<Record<string, string>>({});
  const [notesExpanded, setNotesExpanded] = useState(false);
  const [previewIdx, setPreviewIdx] = useState(0);
  const [prefillNotice, setPrefillNotice] = useState<string | null>(null);
  const [smsPermGranted, setSmsPermGranted] = useState<boolean | null>(null);

  useEffect(() => {
    if (students.length > 0) return;
    const refresh = () => {
      checkNativeSmsPermission().then(setSmsPermGranted);
    };
    refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [students.length]);

  // Long-press quick call modal
  const [quickCallStudent, setQuickCallStudent] = useState<Student | null>(null);
  const cardPressRef = useRef<{
    timer: number | null;
    startX: number;
    startY: number;
    triggered: boolean;
  }>({ timer: null, startX: 0, startY: 0, triggered: false });

  const clearCardPressTimer = () => {
    if (cardPressRef.current.timer != null) {
      window.clearTimeout(cardPressRef.current.timer);
      cardPressRef.current.timer = null;
    }
  };

  const handleCardPointerDown = (
    e: React.PointerEvent<HTMLButtonElement>,
    stu: Student,
  ) => {
    clearCardPressTimer();
    cardPressRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      triggered: false,
      timer: window.setTimeout(() => {
        cardPressRef.current.triggered = true;
        if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
          try {
            navigator.vibrate(25);
          } catch {
            // Ignore
          }
        }
        setQuickCallStudent(stu);
      }, 420),
    };
  };

  const handleCardPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (cardPressRef.current.timer == null) return;
    if (
      Math.abs(e.clientX - cardPressRef.current.startX) > 10 ||
      Math.abs(e.clientY - cardPressRef.current.startY) > 10
    ) {
      clearCardPressTimer();
    }
  };

  const handleCardPointerEnd = () => {
    clearCardPressTimer();
  };

  // Progress modal state
  const [dispatchTargets, setDispatchTargets] = useState<DispatchTarget[]>([]);
  const [isSending, setIsSending] = useState(false);
  const [progressOpen, setProgressOpen] = useState(false);
  const keyboardOpen = useKeyboardOpen();

  // Google Sheets [학급출첵] attendance sync modal state
  const [syncOpen, setSyncOpen] = useState(false);
  const [syncDate, setSyncDate] = useState<string>(() => getLocalDateKey());
  const [syncLoading, setSyncLoading] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncResult, setSyncResult] = useState<AttendanceSyncResult | null>(null);
  const [syncCategoryFilter, setSyncCategoryFilter] = useState<'all' | AttendanceCategoryKey>('all');
  const [syncSelectedIndices, setSyncSelectedIndices] = useState<number[]>([]);
  const [syncAudience, setSyncAudience] = useState<SendAudience>('parent');

  // Quick phone registration modal (when tapping a 📞 미등록 card)
  const [quickPhoneStudent, setQuickPhoneStudent] = useState<Student | null>(null);
  const [quickStudentPhone, setQuickStudentPhone] = useState('');
  const [quickMomPhone, setQuickMomPhone] = useState('');
  const [quickDadPhone, setQuickDadPhone] = useState('');

  // Handle Android Back button to close modals cleanly
  useEffect(() => {
    const onBack = (e: Event) => {
      if (quickPhoneStudent) {
        e.preventDefault();
        setQuickPhoneStudent(null);
      } else if (syncOpen) {
        e.preventDefault();
        setSyncOpen(false);
      } else if (quickCallStudent) {
        e.preventDefault();
        setQuickCallStudent(null);
      } else if (confirmOpen) {
        e.preventDefault();
        setConfirmOpen(false);
      } else if (progressOpen) {
        e.preventDefault();
        if (!isSending) {
          setProgressOpen(false);
          setSelectedStudentIds([]);
        }
      }
    };
    window.addEventListener('app-back', onBack);
    return () => window.removeEventListener('app-back', onBack);
  }, [quickPhoneStudent, syncOpen, quickCallStudent, confirmOpen, progressOpen, isSending]);

  // Drag-to-reorder template chips (supports Android touch via 240ms long-press + desktop drag)
  const [draggingTplId, setDraggingTplId] = useState<string | null>(null);
  const chipRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const dragRef = useRef<{
    tplId: string;
    startX: number;
    startY: number;
    timer: number | null;
    active: boolean;
    didDrag: boolean;
    pointerId: number;
    targetEl: HTMLButtonElement | null;
  } | null>(null);

  const clearDragTimer = () => {
    if (dragRef.current?.timer != null) {
      window.clearTimeout(dragRef.current.timer);
      dragRef.current.timer = null;
    }
  };

  const handleChipPointerDown = (
    e: React.PointerEvent<HTMLButtonElement>,
    tplId: string,
  ) => {
    clearDragTimer();
    const targetEl = e.currentTarget;
    const pointerId = e.pointerId;
    dragRef.current = {
      tplId,
      startX: e.clientX,
      startY: e.clientY,
      timer: window.setTimeout(() => {
        if (!dragRef.current || dragRef.current.tplId !== tplId) return;
        dragRef.current.active = true;
        dragRef.current.didDrag = true;
        setDraggingTplId(tplId);
        setSelectedTemplateId(tplId);
        if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
          try {
            navigator.vibrate(20);
          } catch {
            // Ignore
          }
        }
        try {
          targetEl.setPointerCapture(pointerId);
        } catch {
          // Ignore
        }
      }, 240),
      active: false,
      didDrag: false,
      pointerId,
      targetEl,
    };
  };

  const handleChipPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const st = dragRef.current;
    if (!st) return;

    if (!st.active) {
      // If user moves before long-press triggers, treat as normal horizontal scroll
      if (Math.abs(e.clientX - st.startX) > 10 || Math.abs(e.clientY - st.startY) > 10) {
        clearDragTimer();
      }
      return;
    }

    e.preventDefault();
    const x = e.clientX;

    // Check if pointer crossed another chip's midpoint and swap live
    for (const tpl of audienceTemplates) {
      if (tpl.id === st.tplId) continue;
      const el = chipRefs.current[tpl.id];
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (x >= rect.left && x <= rect.right) {
        onReorderTemplates(audience, st.tplId, tpl.id);
        break;
      }
    }
  };

  const handleChipPointerEnd = () => {
    clearDragTimer();
    if (dragRef.current?.active) {
      try {
        dragRef.current.targetEl?.releasePointerCapture(dragRef.current.pointerId);
      } catch {
        // Ignore
      }
    }
    setDraggingTplId(null);
    if (dragRef.current) {
      dragRef.current.active = false;
    }
  };

  const isStudentMode = audience === 'student';
  const isBothMode = audience === 'both';
  const isCustomMode = selectedTemplateId === CUSTOM_TEMPLATE_ID;

  const audienceTemplates = useMemo(
    () =>
      templates.filter((t) =>
        isStudentMode ? t.audience === 'student' : (t.audience || 'parent') === 'parent',
      ),
    [templates, isStudentMode],
  );

  // Keep selected template synced when switching audience (never overwrite prefill or custom mode)
  useEffect(() => {
    if (prefillRequest) return;
    setSelectedTemplateId((prev) => {
      if (prev === CUSTOM_TEMPLATE_ID) return prev;
      if (
        audienceTemplates.length > 0 &&
        !audienceTemplates.some((t) => t.id === prev)
      ) {
        return audienceTemplates[0].id;
      }
      return prev;
    });
  }, [audienceTemplates, prefillRequest]);

  const activeTemplate = useMemo(
    () =>
      isCustomMode
        ? null
        : audienceTemplates.find((t) => t.id === selectedTemplateId) || audienceTemplates[0],
    [audienceTemplates, selectedTemplateId, isCustomMode],
  );

  const activeClass = useMemo(
    () => classes.find((c) => c.id === activeClassId) || classes[0],
    [classes, activeClassId],
  );

  const classStudents = useMemo(
    () => sortClassStudents(students.filter((s) => s.classId === activeClassId)),
    [students, activeClassId],
  );

  const classNumberMap = useMemo(
    () => buildClassNumberMap(classStudents),
    [classStudents],
  );

  const hasValidPhoneForMode = (stu: Student): boolean => {
    if (isStudentMode) return Boolean(stu.studentPhone?.trim());
    if (isBothMode) {
      return Boolean(stu.studentPhone?.trim() || stu.momPhone?.trim() || stu.dadPhone?.trim());
    }
    return Boolean(stu.momPhone?.trim() || stu.dadPhone?.trim());
  };

  // Only show students who actually have a phone number for the selected mode
  const visibleStudents = useMemo(
    () => classStudents.filter(hasValidPhoneForMode),
    [classStudents, isStudentMode, isBothMode],
  );

  // Drop selected students that don't have a phone in the newly chosen mode
  const handleSwitchAudience = (next: SendAudience) => {
    if (next === audience) return;
    onChangeAudience(next);
    setSelectedStudentIds((prev) =>
      prev.filter((id) => {
        const stu = classStudents.find((s) => s.id === id);
        if (!stu) return false;
        if (next === 'student') return Boolean(stu.studentPhone?.trim());
        if (next === 'both') {
          return Boolean(
            stu.studentPhone?.trim() || stu.momPhone?.trim() || stu.dadPhone?.trim(),
          );
        }
        return Boolean(stu.momPhone?.trim() || stu.dadPhone?.trim());
      }),
    );
  };

  const todayKey = getLocalDateKey();
  const sentTodaySet = useMemo(() => {
    const set = new Set<string>();
    if (isCustomMode || !activeTemplate) return set;

    for (const log of logs) {
      if (log.dateKey !== todayKey || log.status !== 'success') continue;
      if (log.templateTitle !== activeTemplate.title) continue;
      if (isBothMode) {
        set.add(log.studentId);
      } else if (isStudentMode && log.parentRole === 'student') {
        set.add(log.studentId);
      } else if (!isStudentMode && (log.parentRole === 'mom' || log.parentRole === 'dad')) {
        set.add(log.studentId);
      }
    }
    return set;
  }, [logs, todayKey, isStudentMode, isBothMode, isCustomMode, activeTemplate]);

  const selectedStudents = useMemo(
    () =>
      classStudents.filter(
        (s) => selectedStudentIds.includes(s.id) && hasValidPhoneForMode(s),
      ),
    [classStudents, selectedStudentIds, isStudentMode, isBothMode],
  );

  const buildTargets = (bodyText: string): DispatchTarget[] => {
    const now = new Date();
    const list: DispatchTarget[] = [];
    for (const stu of selectedStudents) {
      const msg = renderTemplate(
        bodyText,
        stu.name,
        settings.teacherSignature,
        now,
        studentNotes[stu.id],
      );
      if (isStudentMode || isBothMode) {
        if (stu.studentPhone) {
          list.push({
            key: `${stu.id}-student`,
            studentId: stu.id,
            studentName: stu.name,
            className: activeClass?.name || '',
            parentRole: 'student',
            phone: stu.studentPhone,
            message: msg,
            status: 'pending',
          });
        }
      }
      if (!isStudentMode) {
        if (sendBothParents) {
          if (stu.momPhone) {
            list.push({
              key: `${stu.id}-mom`,
              studentId: stu.id,
              studentName: stu.name,
              className: activeClass?.name || '',
              parentRole: 'mom',
              phone: stu.momPhone,
              message: msg,
              status: 'pending',
            });
          }
          if (stu.dadPhone) {
            list.push({
              key: `${stu.id}-dad`,
              studentId: stu.id,
              studentName: stu.name,
              className: activeClass?.name || '',
              parentRole: 'dad',
              phone: stu.dadPhone,
              message: msg,
              status: 'pending',
            });
          }
        } else {
          if (stu.momPhone) {
            list.push({
              key: `${stu.id}-mom`,
              studentId: stu.id,
              studentName: stu.name,
              className: activeClass?.name || '',
              parentRole: 'mom',
              phone: stu.momPhone,
              message: msg,
              status: 'pending',
            });
          } else if (stu.dadPhone) {
            list.push({
              key: `${stu.id}-dad`,
              studentId: stu.id,
              studentName: stu.name,
              className: activeClass?.name || '',
              parentRole: 'dad',
              phone: stu.dadPhone,
              message: msg,
              status: 'pending',
            });
          }
        }
      }
    }
    return list;
  };

  const totalMessageCount = useMemo(() => {
    let count = 0;
    for (const stu of selectedStudents) {
      if (isStudentMode || isBothMode) {
        if (stu.studentPhone) count++;
      }
      if (!isStudentMode) {
        if (sendBothParents) {
          if (stu.momPhone) count++;
          if (stu.dadPhone) count++;
        } else if (stu.momPhone || stu.dadPhone) {
          count++;
        }
      }
    }
    return count;
  }, [selectedStudents, sendBothParents, isStudentMode, isBothMode]);

  const toggleStudent = (id: string) => {
    setSelectedStudentIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const toggleAll = () => {
    const validIds = classStudents.filter(hasValidPhoneForMode).map((s) => s.id);
    if (selectedStudents.length === validIds.length && validIds.length > 0) {
      setSelectedStudentIds([]);
    } else {
      setSelectedStudentIds(validIds);
    }
  };

  const handleOpenConfirm = () => {
    if (selectedStudents.length === 0) return;
    let initialBody = '';
    if (isCustomMode) {
      const saved = lastCustomDraft[audience];
      const starter = isStudentMode
        ? '{호칭}, '
        : isBothMode
          ? '안녕하세요, {이름} 학생·학부모님. '
          : '안녕하세요, {이름} 학생 학부모님. ';
      initialBody = saved || starter;
    } else if (activeTemplate) {
      initialBody = activeTemplate.body;
    } else {
      return;
    }
    setDraftBody(initialBody);
    setSaveAsTemplate(false);
    setNewTemplateTitle('');
    setNotesExpanded(
      /\{사유\}/.test(initialBody) || Object.keys(studentNotes).length > 0,
    );
    setPreviewIdx(0);
    setConfirmOpen(true);
  };

  const runSequentialDispatch = async (targets: DispatchTarget[]) => {
    setIsSending(true);
    const delayMs = Math.max(500, settings.delayMs || 1500);
    const templateTitle = activeTemplate?.title || '직접 입력';

    for (let i = 0; i < targets.length; i++) {
      const target = targets[i];
      if (target.status === 'success') continue;

      setDispatchTargets((prev) =>
        prev.map((item) =>
          item.key === target.key ? { ...item, status: 'sending', error: undefined } : item,
        ),
      );

      const res = await sendSingleSms(settings, target.phone, target.message);
      const now = new Date();

      onAddLog({
        id: createId('log'),
        timestamp: now.toISOString(),
        dateKey: getLocalDateKey(now),
        studentId: target.studentId,
        studentName: target.studentName,
        className: target.className,
        parentRole: target.parentRole,
        phone: target.phone,
        templateTitle,
        message: target.message,
        status: res.ok ? 'success' : 'failed',
        error: res.error,
      });

      setDispatchTargets((prev) =>
        prev.map((item) =>
          item.key === target.key
            ? { ...item, status: res.ok ? 'success' : 'failed', error: res.error }
            : item,
        ),
      );

      const hasMorePending = targets.slice(i + 1).some((t) => t.status !== 'success');
      if (hasMorePending) {
        await sleep(delayMs);
      }
    }

    setIsSending(false);
  };

  const handleConfirmSend = async () => {
    const trimmed = draftBody.trim();
    if (!trimmed) return;
    if (isCustomMode) {
      setLastCustomDraft((prev) => ({ ...prev, [audience]: trimmed }));
      if (saveAsTemplate && newTemplateTitle.trim()) {
        onAddTemplate({
          id: createId('tpl'),
          audience: isStudentMode ? 'student' : 'parent',
          title: newTemplateTitle.trim(),
          body: trimmed,
        });
      }
    }
    const targets = buildTargets(trimmed);
    if (targets.length === 0) return;
    setConfirmOpen(false);
    setDispatchTargets(targets);
    setProgressOpen(true);
    await runSequentialDispatch(targets);
  };

  const handleRetryFailed = async () => {
    const updated = dispatchTargets.map((t) =>
      t.status === 'failed' ? { ...t, status: 'pending' as const, error: undefined } : t,
    );
    setDispatchTargets(updated);
    await runSequentialDispatch(updated);
  };

  const handleCloseProgress = () => {
    if (isSending) return;
    setProgressOpen(false);
    setSelectedStudentIds([]);
  };

  const successCount = dispatchTargets.filter((t) => t.status === 'success').length;
  const failedCount = dispatchTargets.filter((t) => t.status === 'failed').length;
  const doneCount = successCount + failedCount;

  const roleBadgeLabel = (role: RecipientRole) =>
    role === 'student' ? '학생' : role === 'mom' ? '모' : '부';

  const loadAttendanceFromSheet = async (targetDate: string) => {
    setSyncLoading(true);
    setSyncError(null);
    try {
      const res = await fetchAttendanceFromGoogleSheet(targetDate);
      setSyncResult(res);
      setSyncCategoryFilter('all');
      setSyncSelectedIndices(res.entries.map((_, i) => i));
    } catch (err) {
      const msg = err instanceof Error ? err.message : '출결 시트를 불러오지 못했습니다.';
      if (msg === 'MISSING_CLIENT_ID') {
        setSyncError('설정 ➔ 학급출첵 연동에서 Google Client ID를 먼저 입력해 주세요.');
      } else {
        setSyncError(msg);
      }
    } finally {
      setSyncLoading(false);
    }
  };

  const handleOpenAttendanceSync = () => {
    const today = getLocalDateKey();
    setSyncDate(today);
    setSyncAudience('parent');
    setSyncOpen(true);
    if (getGoogleClientId()) {
      void loadAttendanceFromSheet(today);
    } else {
      setSyncResult(null);
      setSyncError('설정 ➔ 학급출첵 연동에서 Google 로그인을 먼저 연결해 주세요.');
    }
  };

  const matchSheetEntryToStudent = (entry: SheetAttendanceEntry): Student | undefined => {
    const cleanEntryName = cleanStudentDisplayName(entry.name) || entry.name.trim();
    const byNum = classStudents.find(
      (s) => classNumberMap.get(s.id) === entry.studentNumber,
    );
    if (byNum) {
      const cleanByNum = cleanStudentDisplayName(byNum.name) || byNum.name.trim();
      if (!cleanEntryName || cleanByNum === cleanEntryName) return byNum;
    }
    return (
      classStudents.find(
        (s) => (cleanStudentDisplayName(s.name) || s.name.trim()) === cleanEntryName,
      ) || byNum
    );
  };

  const handleApplySyncedAttendance = () => {
    if (!syncResult) return;
    const chosen = syncResult.entries.filter((_, idx) => syncSelectedIndices.includes(idx));
    if (chosen.length === 0) return;

    const matchedIds: string[] = [];
    const notesMap: Record<string, string> = {};
    const unmatchedNames: string[] = [];
    const categories = new Set<AttendanceCategoryKey>();

    for (const entry of chosen) {
      categories.add(entry.category);
      const stu = matchSheetEntryToStudent(entry);
      if (!stu) {
        unmatchedNames.push(`${entry.studentNumber}번 ${entry.name}`);
        continue;
      }
      if (!matchedIds.includes(stu.id)) matchedIds.push(stu.id);
      const noteParts = [
        entry.statusLabel,
        entry.period ? `(${entry.period})` : '',
        entry.note || '',
      ].filter(Boolean);
      if (noteParts.length > 0) {
        notesMap[stu.id] = noteParts.join(' ');
      }
    }

    onChangeAudience(syncAudience);

    // Pick matching template when a clear category is selected
    const primaryCat = categories.size === 1 ? Array.from(categories)[0] : undefined;
    const keyword = primaryCat ? getTemplateKeywordForCategory(primaryCat) : undefined;
    if (keyword) {
      const pool = templates.filter((t) =>
        syncAudience === 'student'
          ? t.audience === 'student'
          : (t.audience || 'parent') === 'parent',
      );
      const matchedTpl = pool.find((t) => t.title.includes(keyword));
      if (matchedTpl) setSelectedTemplateId(matchedTpl.id);
    }

    const targetHasPhone = (stu: Student) => {
      if (syncAudience === 'student') return Boolean(stu.studentPhone?.trim());
      if (syncAudience === 'both') {
        return Boolean(
          stu.studentPhone?.trim() || stu.momPhone?.trim() || stu.dadPhone?.trim(),
        );
      }
      return Boolean(stu.momPhone?.trim() || stu.dadPhone?.trim());
    };

    const matchedStudents = classStudents.filter((s) => matchedIds.includes(s.id));
    const validIds = matchedStudents.filter(targetHasPhone).map((s) => s.id);
    const missingPhoneNames = matchedStudents
      .filter((s) => !targetHasPhone(s))
      .map((s) => cleanStudentDisplayName(s.name) || s.name);

    const notices: string[] = [`[학급출첵] ${syncResult.dateKey} 출결 ${validIds.length}명 적용`];
    if (missingPhoneNames.length > 0) {
      notices.push(`번호 미등록: ${missingPhoneNames.join(', ')}`);
    }
    if (unmatchedNames.length > 0) {
      notices.push(`명단 미일치: ${unmatchedNames.join(', ')}`);
    }

    setSelectedStudentIds(validIds);
    setStudentNotes(notesMap);
    setNotesExpanded(Object.keys(notesMap).length > 0);
    setPrefillNotice(notices.join(' · '));
    setSyncOpen(false);
  };

  const syncFilteredEntries = useMemo(() => {
    if (!syncResult) return [];
    return syncResult.entries
      .map((entry, idx) => ({ entry, idx }))
      .filter(({ entry }) =>
        syncCategoryFilter === 'all' ? true : entry.category === syncCategoryFilter,
      );
  }, [syncResult, syncCategoryFilter]);

  return (
    <div className="space-y-3 pb-36">
      {/* 3-Segment Audience Switch: 학생에게 | 학부모에게 | 모두에게 */}
      <div className="grid grid-cols-3 rounded-lg border border-[#DDD4BF] bg-[#EFE9DC] p-1">
        <button
          type="button"
          onClick={() => handleSwitchAudience('student')}
          className={`rounded-md py-2 text-xs font-bold transition ${
            isStudentMode
              ? 'bg-[#1F513F] text-[#FFFBF2]'
              : 'text-[#6B645A] hover:text-[#1F1D1A]'
          }`}
        >
          학생에게
        </button>
        <button
          type="button"
          onClick={() => handleSwitchAudience('parent')}
          className={`rounded-md py-2 text-xs font-bold transition ${
            audience === 'parent'
              ? 'bg-[#B45309] text-[#FFFBF2]'
              : 'text-[#6B645A] hover:text-[#1F1D1A]'
          }`}
        >
          학부모에게
        </button>
        <button
          type="button"
          onClick={() => handleSwitchAudience('both')}
          className={`rounded-md py-2 text-xs font-bold transition ${
            isBothMode
              ? 'bg-[#1F1D1A] text-[#F7F3EB]'
              : 'text-[#6B645A] hover:text-[#1F1D1A]'
          }`}
        >
          모두에게
        </button>
      </div>

      {/* Missing-phone notice banner after handoff from 수합체크 */}
      {prefillNotice && (
        <div className="flex items-start justify-between gap-2 rounded-lg border border-[#E0C8A4] bg-[#FBF4E6] px-3 py-2 text-xs text-[#7C3A0A]">
          <span className="leading-relaxed font-medium">{prefillNotice}</span>
          <button
            type="button"
            onClick={() => setPrefillNotice(null)}
            className="shrink-0 rounded p-0.5 text-[#9A3412] hover:bg-[#F4E6CE]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Template strip: 직접 입력 on the far left; long-press & drag chips to reorder */}
      <div className="-mx-4 border-y border-[#E5DEC9] bg-[#F1EADD] px-4 py-2.5">
        <div
          className={`no-scrollbar flex items-center gap-1.5 overflow-x-auto select-none ${
            draggingTplId ? 'touch-none' : 'touch-pan-x'
          }`}
        >
          <button
            type="button"
            onClick={() => setSelectedTemplateId(CUSTOM_TEMPLATE_ID)}
            className={`inline-flex shrink-0 items-center gap-1 rounded px-2.5 py-1.5 text-xs transition ${
              isCustomMode
                ? isStudentMode
                  ? 'bg-[#1F513F] font-bold text-[#FFFBF2]'
                  : 'bg-[#B45309] font-bold text-[#FFFBF2]'
                : 'border border-dashed border-[#B7AE9B] bg-[#FFFDF9] font-bold text-[#1F1D1A] hover:border-[#8C8478]'
            }`}
          >
            <PenLine className="h-3.5 w-3.5" />
            직접 입력
          </button>

          {audienceTemplates.map((tpl) => {
            const active = !isCustomMode && tpl.id === activeTemplate?.id;
            const isDragging = draggingTplId === tpl.id;
            return (
              <button
                key={tpl.id}
                ref={(el) => {
                  chipRefs.current[tpl.id] = el;
                }}
                type="button"
                onPointerDown={(e) => handleChipPointerDown(e, tpl.id)}
                onPointerMove={handleChipPointerMove}
                onPointerUp={handleChipPointerEnd}
                onPointerCancel={handleChipPointerEnd}
                onContextMenu={(e) => e.preventDefault()}
                onClick={() => {
                  if (dragRef.current?.didDrag) {
                    dragRef.current.didDrag = false;
                    return;
                  }
                  setSelectedTemplateId(tpl.id);
                }}
                className={`shrink-0 rounded px-2.5 py-1.5 text-xs transition ${
                  isDragging
                    ? isStudentMode
                      ? 'z-10 scale-105 bg-[#1F513F] font-bold text-[#FFFBF2] shadow-md ring-2 ring-[#1F513F]/30'
                      : 'z-10 scale-105 bg-[#B45309] font-bold text-[#FFFBF2] shadow-md ring-2 ring-[#B45309]/30'
                    : active
                      ? isStudentMode
                        ? 'bg-[#1F513F] font-bold text-[#FFFBF2]'
                        : 'bg-[#B45309] font-bold text-[#FFFBF2]'
                      : 'border border-[#DDD4BF] bg-[#FFFDF9] font-medium text-[#57534E] hover:border-[#C7BFA9]'
                }`}
              >
                {tpl.title}
              </button>
            );
          })}
        </div>
      </div>

      {/* Student 4-column dashboard */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs text-[#78716C]">
          <span>
            {isStudentMode
              ? '학생 번호 등록'
              : isBothMode
                ? '전체 연락 가능'
                : '학부모 번호 등록'}{' '}
            {visibleStudents.length}명 ·{' '}
            <strong
              className={
                isStudentMode
                  ? 'text-[#1F513F]'
                  : isBothMode
                    ? 'text-[#1F1D1A]'
                    : 'text-[#B45309]'
              }
            >
              {selectedStudents.length}명 선택
            </strong>
          </span>
          <div className="flex shrink-0 items-center gap-2.5">
            <button
              type="button"
              onClick={handleOpenAttendanceSync}
              className="inline-flex items-center gap-1 rounded border border-[#BDD5C9] bg-[#E8F3EE] px-2 py-0.5 text-[11px] font-bold text-[#1F513F] transition hover:bg-[#DCECE4]"
            >
              <CalendarCheck className="h-3 w-3" />
              출결 불러오기
            </button>
            {visibleStudents.length > 0 && (
              <button
                type="button"
                onClick={toggleAll}
                className="font-semibold text-[#57534E] hover:underline"
              >
                {selectedStudents.length === visibleStudents.length &&
                selectedStudents.length > 0
                  ? '선택 해제'
                  : '전체 선택'}
              </button>
            )}
          </div>
        </div>

        {classStudents.length === 0 ? (
            <div className="rounded-xl border border-[#DDD4BF] bg-[#FFFDF9] p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Smartphone className="h-5 w-5 text-[#B45309]" />
                <h3 className="text-sm font-bold text-[#1F1D1A]">
                  처음 시작하기 (2단계 빠른 설정)
                </h3>
              </div>

              <div className="rounded-lg border border-[#E5DEC9] bg-[#F7F3EB] p-3 text-xs space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-[#1F1D1A]">
                    1단계. 문자(SMS) 발송 권한 허용
                  </span>
                  {smsPermGranted ? (
                    <span className="font-bold text-[#1F513F]">완료 ✓</span>
                  ) : (
                    <span className="font-bold text-[#B45309]">필요</span>
                  )}
                </div>
                {!smsPermGranted && (
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    <button
                      type="button"
                      onClick={async () => {
                        const ok = await requestNativeSmsPermission();
                        setSmsPermGranted(ok);
                      }}
                      className="rounded-md bg-[#B45309] px-2.5 py-1.5 text-xs font-bold text-[#FFFBF2]"
                    >
                      권한 요청
                    </button>
                    <button
                      type="button"
                      onClick={openNativeAppSettings}
                      className="inline-flex items-center gap-1 rounded-md border border-[#DDD4BF] bg-[#FFFDF9] px-2.5 py-1.5 text-xs font-bold text-[#57534E]"
                    >
                      <Settings2 className="h-3.5 w-3.5" /> 앱 정보 열기
                    </button>
                  </div>
                )}
              </div>

              <div className="rounded-lg border border-[#E5DEC9] bg-[#F7F3EB] p-3 text-xs space-y-2">
                <p className="font-bold text-[#1F1D1A]">
                  2단계. 폰 연락처에서 우리 반 불러오기
                </p>
                <p className="text-[#78716C]">
                  어머니·아버지·학생 연락처를 한 번에 검색해 자동 정리합니다.
                </p>
                <button
                  type="button"
                  onClick={onGoToStudents}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1F513F] px-3.5 py-2 text-xs font-bold text-[#FFFBF2]"
                >
                  <Users className="h-3.5 w-3.5" /> 명단 불러오러 가기
                </button>
              </div>
            </div>
        ) : (
          <div className="grid grid-cols-4 gap-1.5">
            {classStudents.map((stu, idx) => {
              const hasPhone = hasValidPhoneForMode(stu);
              const selected = hasPhone && selectedStudentIds.includes(stu.id);
              const sentToday = sentTodaySet.has(stu.id);
              const numLabel = String(classNumberMap.get(stu.id) ?? idx + 1).padStart(2, '0');
              const subLabel = !hasPhone
                ? '📞 미등록'
                : isStudentMode
                  ? '본인'
                  : isBothMode
                    ? [
                        stu.studentPhone ? '본' : '',
                        stu.momPhone ? '모' : '',
                        stu.dadPhone ? '부' : '',
                      ]
                        .filter(Boolean)
                        .join('·')
                    : stu.momPhone && stu.dadPhone
                      ? '모·부'
                      : stu.momPhone
                        ? '모'
                        : '부';

              return (
                <button
                  key={stu.id}
                  type="button"
                  onPointerDown={(e) => handleCardPointerDown(e, stu)}
                  onPointerMove={handleCardPointerMove}
                  onPointerUp={handleCardPointerEnd}
                  onPointerCancel={handleCardPointerEnd}
                  onContextMenu={(e) => e.preventDefault()}
                  onClick={() => {
                    if (cardPressRef.current.triggered) {
                      cardPressRef.current.triggered = false;
                      return;
                    }
                    if (!hasPhone) {
                      setQuickPhoneStudent(stu);
                      setQuickStudentPhone(stu.studentPhone || '');
                      setQuickMomPhone(stu.momPhone || '');
                      setQuickDadPhone(stu.dadPhone || '');
                      return;
                    }
                    toggleStudent(stu.id);
                  }}
                  className={`relative flex flex-col justify-between gap-1 rounded-lg px-2 py-2 text-left transition select-none active:scale-[0.97] ${
                    !hasPhone
                      ? 'border border-dashed border-[#D6CEBC] bg-[#F4EFE4] opacity-65 hover:opacity-95'
                      : selected
                        ? isStudentMode
                          ? 'border-[1.5px] border-[#1F513F] bg-[#E3EFEA]'
                          : 'border-[1.5px] border-[#B45309] bg-[#F4E6CE]'
                        : 'border border-[#E5DEC9] bg-[#FFFDF9] hover:border-[#C7BFA9]'
                  }`}
                >
                  <div className="flex w-full items-center justify-between">
                    <span
                      className={`font-mono text-[11px] tabular-nums ${
                        selected
                          ? isStudentMode
                            ? 'text-[#1F513F]'
                            : 'text-[#9A3412]'
                          : 'text-[#A8A29E]'
                      }`}
                    >
                      {numLabel}
                    </span>

                    {selected ? (
                      <span
                        className={`flex h-3.5 w-3.5 items-center justify-center rounded-sm text-[#FFFBF2] ${
                          isStudentMode ? 'bg-[#1F513F]' : 'bg-[#B45309]'
                        }`}
                      >
                        <Check className="h-2.5 w-2.5 stroke-[3]" />
                      </span>
                    ) : sentToday ? (
                      <span className="rounded-sm border border-[#1F513F] px-1 text-[10px] leading-tight font-bold text-[#1F513F]">
                        완
                      </span>
                    ) : (
                      <span className="h-3.5 w-3.5" />
                    )}
                  </div>

                  <div
                    className={`truncate text-[13px] font-bold tracking-tight ${
                      hasPhone ? 'text-[#1F1D1A]' : 'text-[#78716C]'
                    }`}
                  >
                    {cleanStudentDisplayName(stu.name) || stu.name}
                  </div>

                  <div
                    className={`truncate text-[10px] font-medium ${
                      !hasPhone
                        ? 'text-[#8C8478]'
                        : selected
                          ? isStudentMode
                            ? 'text-[#1F513F]'
                            : 'text-[#9A3412]'
                          : 'text-[#8C8478]'
                    }`}
                  >
                    {subLabel}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Floating Bottom Send Bar (hidden while keyboard is open) */}
      {!keyboardOpen && (
        <div className="fixed right-0 bottom-14 left-0 z-20 mx-auto max-w-lg border-t border-[#E5DEC9] bg-[#F1EADD]/95 px-4 py-2.5 backdrop-blur-sm">
          <button
            type="button"
            disabled={selectedStudents.length === 0 || (!isCustomMode && !activeTemplate)}
            onClick={handleOpenConfirm}
            className={`flex w-full items-center justify-center gap-2 rounded-lg py-3 text-sm font-bold tracking-tight text-[#FFFBF2] transition active:scale-[0.98] disabled:bg-[#CFC7B6] disabled:text-[#8C8478] ${
              isStudentMode
                ? 'bg-[#1F513F] hover:bg-[#173F31]'
                : isBothMode
                  ? 'bg-[#1F1D1A] hover:bg-[#34302B]'
                  : 'bg-[#B45309] hover:bg-[#9A3412]'
            }`}
          >
            {isCustomMode ? <PenLine className="h-4 w-4" /> : <Send className="h-4 w-4" />}
            {selectedStudents.length === 0
              ? '발송할 학생을 선택해 주세요'
              : isCustomMode
                ? `${selectedStudents.length}명(${totalMessageCount}건) ${
                    isStudentMode
                      ? '학생에게'
                      : isBothMode
                        ? '학생·학부모에게'
                        : '학부모께'
                  } 직접 입력하기`
                : `${selectedStudents.length}명(${totalMessageCount}건) ${
                    isStudentMode
                      ? '학생에게'
                      : isBothMode
                        ? '학생·학부모에게'
                        : '학부모께'
                  } ‘${activeTemplate?.title}’ 보내기`}
          </button>
        </div>
      )}

      {/* Confirm & Preview Modal (top-aligned & scrollable above keyboard) */}
      {confirmOpen && (
        <div className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-[#1F1D1A]/55 p-4 pt-6 sm:items-center">
          <div className="my-auto w-full max-w-md rounded-2xl border border-[#DDD4BF] bg-[#F7F3EB] p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between border-b border-[#E5DEC9] pb-2.5">
              <div className="flex items-center gap-2">
                <span
                  className={`rounded px-2 py-0.5 text-xs font-bold text-[#FFFBF2] ${
                    isStudentMode
                      ? 'bg-[#1F513F]'
                      : isBothMode
                        ? 'bg-[#1F1D1A]'
                        : 'bg-[#B45309]'
                  }`}
                >
                  {isStudentMode ? '학생 발송' : isBothMode ? '학생·학부모 발송' : '학부모 발송'}
                </span>
                <h3 className="text-base font-bold text-[#1F1D1A]">발송 전 최종 확인</h3>
              </div>
              <button
                type="button"
                onClick={() => setConfirmOpen(false)}
                className="rounded-md p-1 text-[#78716C] hover:bg-[#EAE3D2]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mb-3 rounded-lg border border-[#E5DEC9] bg-[#F1EADD] px-3 py-2 text-xs text-[#57534E]">
              <strong className="text-[#1F1D1A]">
                {selectedStudents.map((s) => s.name).join(', ')}
              </strong>{' '}
              — 총{' '}
              <strong className={isStudentMode ? 'text-[#1F513F]' : 'text-[#B45309]'}>
                {totalMessageCount}건
              </strong>{' '}
              ({isStudentMode
                ? '학생 본인'
                : isBothMode
                  ? sendBothParents
                    ? '학생+엄마·아빠 모두'
                    : '학생+학부모 대표'
                  : sendBothParents
                    ? '엄마·아빠 모두'
                    : '대표 1인'})
            </div>

            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label className="text-xs font-bold text-[#57534E]">
                {isCustomMode ? '보낼 문구 직접 입력' : '발송 문구 (임시 수정 가능)'}
              </label>
              <div className="flex items-center gap-1">
                {VARIABLES.map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setDraftBody((prev) => prev + v)}
                    className="rounded border border-[#DDD4BF] bg-[#FFFDF9] px-1.5 py-0.5 text-[10px] font-bold text-[#57534E] hover:bg-[#F1EADD]"
                  >
                    +{v}
                  </button>
                ))}
                {draftBody && (
                  <button
                    type="button"
                    onClick={() => setDraftBody('')}
                    className="rounded px-1.5 py-0.5 text-[10px] font-bold text-[#9A3412] hover:bg-[#FBF0E6]"
                  >
                    비우기
                  </button>
                )}
              </div>
            </div>
            <textarea
              value={draftBody}
              onChange={(e) => setDraftBody(e.target.value)}
              rows={4}
              placeholder={
                isStudentMode
                  ? '예: {호칭}, 오늘 방과후 수업 10분 늦게 시작해!'
                  : '예: 안녕하세요, {이름} 학생 학부모님. 내일 준비물 안내드립니다.'
              }
              className="w-full rounded-lg border border-[#DDD4BF] bg-[#FFFDF9] p-3 text-sm leading-relaxed text-[#1F1D1A] focus:border-[#B45309] focus:outline-none"
            />

            {isCustomMode && (
              <div className="mt-2.5 space-y-2 rounded-lg border border-[#E5DEC9] bg-[#F1EADD] px-3 py-2">
                <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-[#57534E]">
                  <input
                    type="checkbox"
                    checked={saveAsTemplate}
                    onChange={(e) => setSaveAsTemplate(e.target.checked)}
                    className="h-4 w-4 accent-[#B45309]"
                  />
                  이 문구를 {isStudentMode ? '학생용' : '학부모용'} 템플릿으로도 저장
                </label>
                {saveAsTemplate && (
                  <input
                    type="text"
                    value={newTemplateTitle}
                    onChange={(e) => setNewTemplateTitle(e.target.value)}
                    placeholder="템플릿 제목 입력 (예: 체육복 안내)"
                    className="w-full rounded-md border border-[#DDD4BF] bg-[#FFFDF9] px-2.5 py-1.5 text-xs text-[#1F1D1A] focus:border-[#B45309] focus:outline-none"
                  />
                )}
              </div>
            )}

            {/* Per-student one-line note ({사유}) collapsible editor */}
            <div className="mt-2.5 rounded-lg border border-[#E5DEC9] bg-[#F1EADD]">
              <button
                type="button"
                onClick={() => setNotesExpanded((v) => !v)}
                className="flex w-full items-center justify-between px-3 py-2 text-xs font-bold text-[#57534E]"
              >
                <span>
                  학생별 개별 내용(사유) 입력{' '}
                  {Object.values(studentNotes).filter((v) => v.trim()).length > 0 && (
                    <strong className={isStudentMode ? 'text-[#1F513F]' : 'text-[#B45309]'}>
                      ({Object.values(studentNotes).filter((v) => v.trim()).length}명 입력됨)
                    </strong>
                  )}
                </span>
                {notesExpanded ? (
                  <ChevronUp className="h-4 w-4 text-[#78716C]" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-[#78716C]" />
                )}
              </button>

              {notesExpanded && (
                <div className="space-y-1.5 border-t border-[#E5DEC9] px-3 py-2.5">
                  <p className="text-[11px] text-[#78716C]">
                    문구에 <code className="font-mono font-bold">{'{사유}'}</code>를 넣으면 그
                    자리에 치환되고, 없으면 문구 끝에 괄호로 추가됩니다.
                  </p>
                  {selectedStudents.map((stu) => (
                    <div key={stu.id} className="flex items-center gap-2">
                      <span className="w-14 shrink-0 truncate text-xs font-bold text-[#1F1D1A]">
                        {cleanStudentDisplayName(stu.name) || stu.name}
                      </span>
                      <input
                        type="text"
                        value={studentNotes[stu.id] || ''}
                        onChange={(e) =>
                          setStudentNotes((prev) => ({ ...prev, [stu.id]: e.target.value }))
                        }
                        placeholder="예: 9시 15분 지각 / 수학 프린트"
                        className="min-w-0 flex-1 rounded-md border border-[#DDD4BF] bg-[#FFFDF9] px-2.5 py-1.5 text-xs text-[#1F1D1A] focus:border-[#B45309] focus:outline-none"
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>

            {selectedStudents.length > 0 && draftBody.trim() && (() => {
              const safeIdx = Math.min(previewIdx, selectedStudents.length - 1);
              const previewStu = selectedStudents[safeIdx];
              const rendered = renderTemplate(
                draftBody,
                previewStu.name,
                settings.teacherSignature,
                new Date(),
                studentNotes[previewStu.id],
              );
              const bytes = getSmsByteLength(rendered);
              const isLms = bytes > 90;

              return (
                <div className="mt-3 rounded-lg border border-[#E5DEC9] bg-[#FFFDF9] p-3 text-xs leading-relaxed text-[#1F1D1A]">
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-[#78716C]">
                      실제 치환 미리보기 ({cleanStudentDisplayName(previewStu.name) || previewStu.name})
                    </span>

                    <div className="flex items-center gap-1.5">
                      <span
                        className={`font-mono text-[10px] font-bold tabular-nums ${
                          isLms ? 'text-[#B45309]' : 'text-[#78716C]'
                        }`}
                      >
                        {bytes}/{isLms ? '2000B LMS' : '90B SMS'}
                      </span>

                      {selectedStudents.length > 1 && (
                        <div className="inline-flex items-center gap-0.5 rounded border border-[#DDD4BF] bg-[#F7F3EB] px-1 py-0.5">
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewIdx(
                                (prev) =>
                                  (prev - 1 + selectedStudents.length) % selectedStudents.length,
                              )
                            }
                            className="p-0.5 text-[#57534E] hover:text-[#1F1D1A]"
                            aria-label="이전 학생 미리보기"
                          >
                            <ChevronLeft className="h-3 w-3" />
                          </button>
                          <span className="font-mono text-[10px] font-bold text-[#1F1D1A] tabular-nums">
                            {safeIdx + 1}/{selectedStudents.length}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewIdx((prev) => (prev + 1) % selectedStudents.length)
                            }
                            className="p-0.5 text-[#57534E] hover:text-[#1F1D1A]"
                            aria-label="다음 학생 미리보기"
                          >
                            <ChevronRight className="h-3 w-3" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                  <p className="whitespace-pre-wrap">{rendered}</p>
                </div>
              );
            })()}

            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => setConfirmOpen(false)}
                className="flex-1 rounded-lg border border-[#DDD4BF] bg-[#F1EADD] py-3 text-sm font-bold text-[#57534E]"
              >
                취소
              </button>
              <button
                type="button"
                disabled={!draftBody.trim()}
                onClick={handleConfirmSend}
                className={`flex-1 rounded-lg py-3 text-sm font-bold text-[#FFFBF2] disabled:bg-[#CFC7B6] ${
                  isStudentMode ? 'bg-[#1F513F]' : 'bg-[#B45309]'
                }`}
              >
                {totalMessageCount}건 순차 발송
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Long-Press Quick Call & Student History Modal */}
      {quickCallStudent && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-[#1F1D1A]/55 sm:items-center sm:p-4"
          onClick={() => setQuickCallStudent(null)}
        >
          <div
            className="w-full max-w-md rounded-t-2xl border border-[#DDD4BF] bg-[#F7F3EB] p-5 shadow-2xl sm:rounded-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between border-b border-[#E5DEC9] pb-2.5">
              <div>
                <h3 className="text-base font-bold text-[#1F1D1A]">
                  {cleanStudentDisplayName(quickCallStudent.name) || quickCallStudent.name}
                </h3>
                {quickCallStudent.memo && (
                  <p className="text-xs text-[#78716C]">{quickCallStudent.memo}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setQuickCallStudent(null)}
                className="rounded-md p-1 text-[#78716C] hover:bg-[#EAE3D2]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-2">
              {quickCallStudent.studentPhone && (
                <button
                  type="button"
                  onClick={() => dialPhoneNative(quickCallStudent.studentPhone!)}
                  className="flex w-full items-center justify-between rounded-lg bg-[#1F513F] px-4 py-3 text-sm font-bold text-[#FFFBF2] transition active:scale-[0.99]"
                >
                  <span className="inline-flex items-center gap-2">
                    <Phone className="h-4 w-4" /> 학생 본인에게 전화
                  </span>
                  <span className="font-mono text-xs opacity-90">
                    {quickCallStudent.studentPhone}
                  </span>
                </button>
              )}

              {quickCallStudent.momPhone && (
                <button
                  type="button"
                  onClick={() => dialPhoneNative(quickCallStudent.momPhone)}
                  className="flex w-full items-center justify-between rounded-lg bg-[#B45309] px-4 py-3 text-sm font-bold text-[#FFFBF2] transition active:scale-[0.99]"
                >
                  <span className="inline-flex items-center gap-2">
                    <Phone className="h-4 w-4" /> 어머니에게 전화
                  </span>
                  <span className="font-mono text-xs opacity-90">{quickCallStudent.momPhone}</span>
                </button>
              )}

              {quickCallStudent.dadPhone && (
                <button
                  type="button"
                  onClick={() => dialPhoneNative(quickCallStudent.dadPhone)}
                  className="flex w-full items-center justify-between rounded-lg bg-[#1F1D1A] px-4 py-3 text-sm font-bold text-[#F7F3EB] transition active:scale-[0.99]"
                >
                  <span className="inline-flex items-center gap-2">
                    <Phone className="h-4 w-4" /> 아버지에게 전화
                  </span>
                  <span className="font-mono text-xs opacity-90">{quickCallStudent.dadPhone}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  const targetName =
                    cleanStudentDisplayName(quickCallStudent.name) || quickCallStudent.name;
                  setQuickCallStudent(null);
                  onViewStudentHistory(targetName);
                }}
                className="mt-1 flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#DDD4BF] bg-[#FFFDF9] py-2.5 text-xs font-bold text-[#57534E] hover:bg-[#F1EADD]"
              >
                <History className="h-4 w-4" /> 이 학생 발송 기록 모아보기
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Sequential Dispatch Progress Modal */}
      {progressOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#1F1D1A]/60 sm:items-center sm:p-4">
          <div className="flex max-h-[85vh] w-full max-w-md flex-col rounded-t-2xl border border-[#DDD4BF] bg-[#F7F3EB] p-5 shadow-2xl sm:rounded-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-base font-bold text-[#1F1D1A]">
                {isSending ? '순차 발송 중...' : '발송 결과'}
              </h3>
              <span className="font-mono text-xs font-bold text-[#78716C] tabular-nums">
                {doneCount} / {dispatchTargets.length}
              </span>
            </div>

            <div className="mb-4 h-2 w-full overflow-hidden rounded-full bg-[#E5DEC9]">
              <div
                className={`h-full transition-all duration-300 ${
                  isStudentMode ? 'bg-[#1F513F]' : 'bg-[#B45309]'
                }`}
                style={{
                  width: `${
                    dispatchTargets.length > 0
                      ? Math.round((doneCount / dispatchTargets.length) * 100)
                      : 0
                  }%`,
                }}
              />
            </div>

            <div className="flex-1 space-y-2 overflow-y-auto pr-1">
              {dispatchTargets.map((item) => (
                <div
                  key={item.key}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[#E5DEC9] bg-[#FFFDF9] px-3 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-[#1F1D1A]">
                      {item.studentName}{' '}
                      <span className="font-normal text-[#78716C]">
                        ({roleBadgeLabel(item.parentRole)})
                      </span>
                    </div>
                    <div className="font-mono text-[11px] text-[#8C8478]">{item.phone}</div>
                    {item.error && (
                      <p className="mt-0.5 text-[11px] text-[#9A3412]">{item.error}</p>
                    )}
                  </div>
                  <div className="shrink-0">
                    {item.status === 'pending' && (
                      <span className="text-[#A8A29E]">대기</span>
                    )}
                    {item.status === 'sending' && (
                      <Loader2 className="h-4 w-4 animate-spin text-[#B45309]" />
                    )}
                    {item.status === 'success' && (
                      <CheckCircle2 className="h-4 w-4 text-[#1F513F]" />
                    )}
                    {item.status === 'failed' && (
                      <AlertCircle className="h-4 w-4 text-[#9A3412]" />
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-4 flex gap-2">
              {!isSending && failedCount > 0 && (
                <button
                  type="button"
                  onClick={handleRetryFailed}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#D4A78B] bg-[#FBF0E6] py-3 text-sm font-bold text-[#9A3412]"
                >
                  <RefreshCw className="h-4 w-4" />
                  실패 {failedCount}건 재전송
                </button>
              )}
              <button
                type="button"
                disabled={isSending}
                onClick={handleCloseProgress}
                className="flex-1 rounded-lg bg-[#1F1D1A] py-3 text-sm font-bold text-[#F7F3EB] disabled:opacity-40"
              >
                {isSending ? '잠시만 기다려 주세요' : '확인'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Google Sheets [학급출첵] Attendance Sync Modal */}
      {syncOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-[#1F1D1A]/55 sm:items-center sm:p-4"
          onClick={() => setSyncOpen(false)}
        >
          <div
            className="flex max-h-[86vh] w-full max-w-lg flex-col rounded-t-2xl border border-[#DDD4BF] bg-[#F7F3EB] p-5 shadow-2xl sm:rounded-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between border-b border-[#E5DEC9] pb-2.5">
              <div>
                <h3 className="text-base font-bold text-[#1F1D1A]">
                  학급출첵 출결 불러오기
                </h3>
                {syncResult && (
                  <p className="text-[11px] text-[#78716C]">{syncResult.spreadsheetTitle}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSyncOpen(false)}
                className="rounded-md p-1 text-[#78716C] hover:bg-[#EAE3D2]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Date Picker + Refresh */}
            <div className="mb-3 flex items-center gap-2">
              <input
                type="date"
                value={syncDate}
                onChange={(e) => {
                  const nextDate = e.target.value;
                  setSyncDate(nextDate);
                  if (nextDate && getGoogleClientId()) {
                    void loadAttendanceFromSheet(nextDate);
                  }
                }}
                className="min-w-0 flex-1 rounded-lg border border-[#DDD4BF] bg-[#FFFDF9] px-3 py-2 font-mono text-xs font-bold text-[#1F1D1A] focus:border-[#1F513F] focus:outline-none"
              />
              <button
                type="button"
                disabled={syncLoading}
                onClick={() => void loadAttendanceFromSheet(syncDate)}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#1F513F] px-3 py-2 text-xs font-bold text-[#FFFBF2] disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncLoading ? 'animate-spin' : ''}`} />
                불러오기
              </button>
            </div>

            {syncLoading ? (
              <div className="flex flex-col items-center justify-center py-10 text-xs text-[#78716C]">
                <Loader2 className="mb-2 h-6 w-6 animate-spin text-[#1F513F]" />
                구글 시트에서 출결 기록을 가져오는 중...
              </div>
            ) : syncError ? (
              <div className="space-y-3 rounded-xl border border-[#E0C8A4] bg-[#FBF4E6] p-4 text-xs text-[#7C3A0A]">
                <p className="leading-relaxed font-medium">{syncError}</p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSyncOpen(false);
                      onGoToSettings();
                    }}
                    className="rounded-lg bg-[#1F1D1A] px-3.5 py-2 text-xs font-bold text-[#F7F3EB]"
                  >
                    설정에서 Google 연결하기
                  </button>
                  {getGoogleClientId() && !getStoredGoogleUser() && (
                    <button
                      type="button"
                      onClick={() => void loadAttendanceFromSheet(syncDate)}
                      className="rounded-lg bg-[#B45309] px-3.5 py-2 text-xs font-bold text-[#FFFBF2]"
                    >
                      Google 로그인
                    </button>
                  )}
                </div>
              </div>
            ) : syncResult && syncResult.entries.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#D6CEBC] bg-[#FFFDF9] px-4 py-10 text-center">
                <CheckCircle2 className="mx-auto mb-2 h-7 w-7 text-[#1F513F]" />
                <p className="text-sm font-bold text-[#1F1D1A]">
                  {syncResult.dateKey} 출결 특이사항이 없습니다
                </p>
                <p className="mt-1 text-xs text-[#78716C]">
                  지각·결석·조퇴·결과 기록이 없거나 아직 시트에 동기화되지 않았습니다.
                </p>
              </div>
            ) : syncResult ? (
              <>
                {/* Category filter chips */}
                <div className="mb-2.5 flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { key: 'all', label: `전체 ${syncResult.entries.length}` },
                      {
                        key: 'tardy',
                        label: `지각 ${syncResult.entries.filter((e) => e.category === 'tardy').length}`,
                      },
                      {
                        key: 'absence',
                        label: `결석 ${syncResult.entries.filter((e) => e.category === 'absence').length}`,
                      },
                      {
                        key: 'early',
                        label: `조퇴 ${syncResult.entries.filter((e) => e.category === 'early').length}`,
                      },
                      {
                        key: 'result',
                        label: `결과 ${syncResult.entries.filter((e) => e.category === 'result').length}`,
                      },
                    ] as const
                  ).map((chip) => {
                    const count =
                      chip.key === 'all'
                        ? syncResult.entries.length
                        : syncResult.entries.filter((e) => e.category === chip.key).length;
                    if (chip.key !== 'all' && count === 0) return null;
                    return (
                      <button
                        key={chip.key}
                        type="button"
                        onClick={() => {
                          setSyncCategoryFilter(chip.key);
                          setSyncSelectedIndices(
                            syncResult.entries
                              .map((e, i) => ({ e, i }))
                              .filter(({ e }) =>
                                chip.key === 'all' ? true : e.category === chip.key,
                              )
                              .map(({ i }) => i),
                          );
                        }}
                        className={`rounded-md px-2.5 py-1 text-[11px] transition ${
                          syncCategoryFilter === chip.key
                            ? 'bg-[#1F1D1A] font-bold text-[#F7F3EB]'
                            : 'border border-[#DDD4BF] bg-[#FFFDF9] font-medium text-[#57534E]'
                        }`}
                      >
                        {chip.label}
                      </button>
                    );
                  })}
                </div>

                {/* Attendance entries list */}
                <div className="flex-1 space-y-1.5 overflow-y-auto pr-0.5">
                  {syncFilteredEntries.map(({ entry, idx }) => {
                    const checked = syncSelectedIndices.includes(idx);
                    const matched = matchSheetEntryToStudent(entry);
                    return (
                      <button
                        key={`${entry.studentNumber}-${entry.name}-${idx}`}
                        type="button"
                        onClick={() =>
                          setSyncSelectedIndices((prev) =>
                            prev.includes(idx)
                              ? prev.filter((i) => i !== idx)
                              : [...prev, idx],
                          )
                        }
                        className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs transition ${
                          checked
                            ? 'border-[#1F513F] bg-[#E8F3EE]'
                            : 'border-[#E5DEC9] bg-[#FFFDF9]'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-[11px] text-[#78716C]">
                              {String(entry.studentNumber).padStart(2, '0')}
                            </span>
                            <span className="font-bold text-[#1F1D1A]">{entry.name}</span>
                            <span className="rounded bg-[#FBF0E6] px-1.5 py-0.5 text-[10px] font-bold text-[#B45309]">
                              {entry.statusLabel}
                            </span>
                            {!matched && (
                              <span className="text-[10px] font-semibold text-[#9A3412]">
                                (명단 없음)
                              </span>
                            )}
                          </div>
                          {(entry.period || entry.note) && (
                            <p className="mt-0.5 truncate text-[11px] text-[#57534E]">
                              {[entry.period, entry.note].filter(Boolean).join(' · ')}
                            </p>
                          )}
                        </div>
                        <span
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border ${
                            checked
                              ? 'border-[#1F513F] bg-[#1F513F] text-[#FFFBF2]'
                              : 'border-[#C7BFA9] bg-[#FFFDF9]'
                          }`}
                        >
                          {checked && <Check className="h-3 w-3 stroke-[3]" />}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Target audience choice */}
                <div className="mt-3 grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { key: 'parent', label: '학부모에게' },
                      { key: 'student', label: '학생에게' },
                      { key: 'both', label: '모두에게' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setSyncAudience(opt.key)}
                      className={`rounded-lg py-2 text-xs font-bold transition ${
                        syncAudience === opt.key
                          ? opt.key === 'student'
                            ? 'bg-[#1F513F] text-[#FFFBF2]'
                            : opt.key === 'parent'
                              ? 'bg-[#B45309] text-[#FFFBF2]'
                              : 'bg-[#1F1D1A] text-[#F7F3EB]'
                          : 'border border-[#DDD4BF] bg-[#FFFDF9] text-[#57534E]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  disabled={syncSelectedIndices.length === 0}
                  onClick={handleApplySyncedAttendance}
                  className="mt-3 w-full rounded-lg bg-[#1F1D1A] py-3 text-sm font-bold text-[#F7F3EB] disabled:bg-[#CFC7B6]"
                >
                  선택 {syncSelectedIndices.length}명 발송 화면에 적용
                </button>
              </>
            ) : null}
          </div>
        </div>
      )}

      {/* Quick Phone Registration Modal (tapping a 📞 미등록 card) */}
      {quickPhoneStudent && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-[#1F1D1A]/55 p-4 pt-10 sm:items-center sm:pt-4"
          onClick={() => setQuickPhoneStudent(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[#DDD4BF] bg-[#F7F3EB] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between border-b border-[#E5DEC9] pb-2.5">
              <div>
                <h3 className="text-base font-bold text-[#1F1D1A]">
                  {cleanStudentDisplayName(quickPhoneStudent.name) || quickPhoneStudent.name} 번호 등록
                </h3>
                <p className="text-[11px] text-[#78716C]">
                  {isStudentMode
                    ? '학생 본인 번호를 입력하면 바로 문자를 보낼 수 있습니다.'
                    : '학부모(어머니·아버지) 번호를 입력하면 바로 문자를 보낼 수 있습니다.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setQuickPhoneStudent(null)}
                className="rounded-md p-1 text-[#78716C] hover:bg-[#EAE3D2]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-bold text-[#1F513F]">
                  학생 본인 번호
                </label>
                <input
                  type="tel"
                  value={quickStudentPhone}
                  onChange={(e) => setQuickStudentPhone(formatPhoneDisplay(e.target.value))}
                  placeholder="010-0000-0000"
                  className="w-full rounded-lg border border-[#DDD4BF] bg-[#FFFDF9] px-3 py-2.5 font-mono text-sm text-[#1F1D1A] focus:border-[#1F513F] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-[#B45309]">
                  어머니 번호
                </label>
                <input
                  type="tel"
                  value={quickMomPhone}
                  onChange={(e) => setQuickMomPhone(formatPhoneDisplay(e.target.value))}
                  placeholder="010-0000-0000"
                  className="w-full rounded-lg border border-[#DDD4BF] bg-[#FFFDF9] px-3 py-2.5 font-mono text-sm text-[#1F1D1A] focus:border-[#B45309] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-[#57534E]">
                  아버지 번호
                </label>
                <input
                  type="tel"
                  value={quickDadPhone}
                  onChange={(e) => setQuickDadPhone(formatPhoneDisplay(e.target.value))}
                  placeholder="010-0000-0000"
                  className="w-full rounded-lg border border-[#DDD4BF] bg-[#FFFDF9] px-3 py-2.5 font-mono text-sm text-[#1F1D1A] focus:border-[#B45309] focus:outline-none"
                />
              </div>
            </div>

            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={() => setQuickPhoneStudent(null)}
                className="flex-1 rounded-lg border border-[#DDD4BF] bg-[#F1EADD] py-2.5 text-sm font-bold text-[#57534E]"
              >
                취소
              </button>
              <button
                type="button"
                onClick={() => {
                  const updated: Student = {
                    ...quickPhoneStudent,
                    studentPhone: quickStudentPhone.trim(),
                    momPhone: quickMomPhone.trim(),
                    dadPhone: quickDadPhone.trim(),
                  };
                  onUpdateStudent(updated);
                  setQuickPhoneStudent(null);
                }}
                className="flex-1 rounded-lg bg-[#1F1D1A] py-2.5 text-sm font-bold text-[#F7F3EB]"
              >
                저장
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
