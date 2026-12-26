import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ClipboardCheck,
  Copy,
  Plus,
  Send,
  SlidersHorizontal,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { ClassGroup, CollectionItem, SendAudience, Student } from '../types';
import {
  buildClassNumberMap,
  cleanStudentDisplayName,
  createId,
  sortClassStudents,
} from '../lib/storage';
import { copyTextNative } from '../lib/sms';
import { useKeyboardOpen } from '../lib/useKeyboardOpen';

interface ChecklistTabProps {
  classes: ClassGroup[];
  activeClassId: string;
  students: Student[];
  collections: CollectionItem[];
  onChangeCollections: (next: CollectionItem[]) => void;
  onGoToStudents: () => void;
  onSendUnsubmitted: (payload: {
    audience: SendAudience;
    studentIds: string[];
    customBody: string;
  }) => void;
}

type FilterMode = 'all' | 'unsubmitted' | 'submitted';
type NameFormat = 'num_name' | 'name_only' | 'num_only';

export default function ChecklistTab({
  classes,
  activeClassId,
  students,
  collections,
  onChangeCollections,
  onGoToStudents,
  onSendUnsubmitted,
}: ChecklistTabProps) {
  const [activeItemId, setActiveItemId] = useState<string>('');
  const [filter, setFilter] = useState<FilterMode>('all');
  const [quickNums, setQuickNums] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const keyboardOpen = useKeyboardOpen();

  // New item modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newDeadline, setNewDeadline] = useState('');
  const [newTargetMode, setNewTargetMode] = useState<'all' | 'subset'>('all');
  const [newTargetIds, setNewTargetIds] = useState<string[]>([]);
  const [newTargetQuickNums, setNewTargetQuickNums] = useState('');

  // Inline target editing mode
  const [editingTargets, setEditingTargets] = useState(false);

  // Copy modal
  const [copyOpen, setCopyOpen] = useState(false);
  const [nameFormat, setNameFormat] = useState<NameFormat>('num_name');

  // Audience picker modal when clicking "미제출 N명 문자 보내기"
  const [sendChoiceOpen, setSendChoiceOpen] = useState(false);

  // Per-student memo modal (on long-press)
  const [memoStudent, setMemoStudent] = useState<Student | null>(null);
  const [memoDraft, setMemoDraft] = useState('');
  const pressRef = useRef<{
    timer: number | null;
    startX: number;
    startY: number;
    triggered: boolean;
  }>({ timer: null, startX: 0, startY: 0, triggered: false });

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

  const classCollections = useMemo(
    () => collections.filter((c) => c.classId === activeClassId),
    [collections, activeClassId],
  );

  useEffect(() => {
    if (
      classCollections.length > 0 &&
      !classCollections.some((c) => c.id === activeItemId)
    ) {
      setActiveItemId(classCollections[0].id);
    } else if (classCollections.length === 0) {
      setActiveItemId('');
    }
  }, [classCollections, activeItemId]);

  useEffect(() => {
    setEditingTargets(false);
  }, [activeItemId, activeClassId]);

  const activeItem = useMemo(
    () => classCollections.find((c) => c.id === activeItemId) || classCollections[0] || null,
    [classCollections, activeItemId],
  );

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2600);
  };

  const updateActiveItem = (updater: (item: CollectionItem) => CollectionItem) => {
    if (!activeItem) return;
    onChangeCollections(
      collections.map((c) => (c.id === activeItem.id ? updater(c) : c)),
    );
  };

  const numToStudentMap = useMemo(() => {
    const map = new Map<number, Student>();
    classStudents.forEach((stu) => {
      const n = classNumberMap.get(stu.id);
      if (n != null && !map.has(n)) map.set(n, stu);
    });
    return map;
  }, [classStudents, classNumberMap]);

  const parseQuickNumbersToIds = (raw: string, pool?: Set<string>): string[] => {
    const nums = raw
      .split(/[\s,./]+/)
      .map((token) => parseInt(token, 10))
      .filter((n) => Number.isFinite(n) && n >= 1);

    return Array.from(
      new Set(
        nums
          .map((n) => numToStudentMap.get(n)?.id)
          .filter(
            (id): id is string => typeof id === 'string' && (!pool || pool.has(id)),
          ),
      ),
    );
  };

  const resetCreateModal = () => {
    setNewTitle('');
    setNewDeadline('');
    setNewTargetMode('all');
    setNewTargetIds([]);
    setNewTargetQuickNums('');
    setCreateOpen(false);
  };

  const handleApplyNewTargetNums = () => {
    if (!newTargetQuickNums.trim()) return;
    const matchedIds = parseQuickNumbersToIds(newTargetQuickNums);
    if (matchedIds.length === 0) {
      showToast('일치하는 출석번호가 없습니다.');
      return;
    }
    setNewTargetIds((prev) => {
      const set = new Set(prev);
      for (const id of matchedIds) {
        if (set.has(id)) set.delete(id);
        else set.add(id);
      }
      return Array.from(set);
    });
    setNewTargetQuickNums('');
  };

  const handleCreateItem = () => {
    if (!newTitle.trim()) return;
    if (newTargetMode === 'subset' && newTargetIds.length === 0) return;

    const allSelected =
      newTargetMode === 'all' ||
      (newTargetIds.length === classStudents.length &&
        classStudents.every((s) => newTargetIds.includes(s.id)));

    const created: CollectionItem = {
      id: createId('col'),
      classId: activeClassId,
      title: newTitle.trim(),
      deadline: newDeadline.trim() || undefined,
      targetIds: allSelected ? undefined : newTargetIds,
      submittedIds: [],
      memos: {},
      createdAt: new Date().toISOString(),
    };
    onChangeCollections([created, ...collections]);
    setActiveItemId(created.id);
    resetCreateModal();
    setFilter('all');
    setEditingTargets(false);
  };

  const handleDeleteActiveItem = () => {
    if (!activeItem) return;
    if (!window.confirm(`'${activeItem.title}' 수합 안건을 삭제할까요?`)) return;
    onChangeCollections(collections.filter((c) => c.id !== activeItem.id));
  };

  const toggleSubmitted = (studentId: string) => {
    updateActiveItem((item) => {
      const exists = item.submittedIds.includes(studentId);
      return {
        ...item,
        submittedIds: exists
          ? item.submittedIds.filter((id) => id !== studentId)
          : [...item.submittedIds, studentId],
      };
    });
  };

  const targetIdSet = useMemo(
    () => (activeItem?.targetIds ? new Set(activeItem.targetIds) : null),
    [activeItem],
  );

  const isSubsetItem = targetIdSet !== null;

  const targetStudents = useMemo(
    () => (targetIdSet ? classStudents.filter((s) => targetIdSet.has(s.id)) : classStudents),
    [classStudents, targetIdSet],
  );

  const toggleTargetStudent = (studentId: string) => {
    updateActiveItem((item) => {
      const currentSet = new Set(
        item.targetIds ?? classStudents.map((s) => s.id),
      );
      if (currentSet.has(studentId)) currentSet.delete(studentId);
      else currentSet.add(studentId);

      const nextArr = classStudents
        .map((s) => s.id)
        .filter((id) => currentSet.has(id));
      const isAll = nextArr.length === classStudents.length;
      return {
        ...item,
        targetIds: isAll ? undefined : nextArr,
      };
    });
  };

  const handleSetAllTargets = () => {
    updateActiveItem((item) => ({
      ...item,
      targetIds: undefined,
    }));
    showToast('전체 학생 대상으로 변경했습니다.');
  };

  const handleQuickNumberSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeItem || !quickNums.trim()) return;

    if (editingTargets) {
      const matchedIds = parseQuickNumbersToIds(quickNums);
      if (matchedIds.length === 0) {
        showToast('일치하는 출석번호가 없습니다. 번호를 확인해 주세요.');
        return;
      }
      updateActiveItem((item) => {
        const currentSet = new Set(
          item.targetIds ?? classStudents.map((s) => s.id),
        );
        for (const id of matchedIds) {
          if (currentSet.has(id)) currentSet.delete(id);
          else currentSet.add(id);
        }
        const nextArr = classStudents
          .map((s) => s.id)
          .filter((id) => currentSet.has(id));
        const isAll = nextArr.length === classStudents.length;
        return {
          ...item,
          targetIds: isAll ? undefined : nextArr,
        };
      });
      setQuickNums('');
      showToast(`${matchedIds.length}명 대상 여부를 전환했습니다.`);
      return;
    }

    const allowedPool = targetIdSet ?? undefined;
    const matchedIds = parseQuickNumbersToIds(quickNums, allowedPool);

    if (matchedIds.length === 0) {
      showToast(
        isSubsetItem
          ? '대상 학생 중 일치하는 출석번호가 없습니다.'
          : '일치하는 출석번호가 없습니다. 번호를 확인해 주세요.',
      );
      return;
    }

    updateActiveItem((item) => {
      const set = new Set(item.submittedIds);
      for (const id of matchedIds) {
        if (set.has(id)) set.delete(id);
        else set.add(id);
      }
      return { ...item, submittedIds: Array.from(set) };
    });
    setQuickNums('');
    showToast(`${matchedIds.length}명 제출 상태를 전환했습니다.`);
  };

  const handleMarkAllSubmitted = () => {
    if (!activeItem) return;
    updateActiveItem((item) => ({
      ...item,
      submittedIds: Array.from(
        new Set([...item.submittedIds, ...targetStudents.map((s) => s.id)]),
      ),
    }));
  };

  const handleResetAll = () => {
    if (!activeItem) return;
    if (!window.confirm('이 안건의 제출 체크를 모두 초기화할까요?')) return;
    updateActiveItem((item) => ({ ...item, submittedIds: [] }));
  };

  const submittedSet = useMemo(
    () => new Set(activeItem?.submittedIds || []),
    [activeItem],
  );

  const submittedCount = useMemo(
    () => targetStudents.filter((s) => submittedSet.has(s.id)).length,
    [targetStudents, submittedSet],
  );

  const unsubmittedStudents = useMemo(
    () => targetStudents.filter((s) => !submittedSet.has(s.id)),
    [targetStudents, submittedSet],
  );

  const completionPct =
    targetStudents.length > 0
      ? Math.round((submittedCount / targetStudents.length) * 100)
      : 0;

  const displayedStudents = useMemo(() => {
    return targetStudents
      .map((stu, idx) => ({
        stu,
        num: classNumberMap.get(stu.id) ?? idx + 1,
        submitted: submittedSet.has(stu.id),
      }))
      .filter((entry) => {
        if (filter === 'unsubmitted') return !entry.submitted;
        if (filter === 'submitted') return entry.submitted;
        return true;
      });
  }, [targetStudents, classNumberMap, submittedSet, filter]);

  // Long-press memo handlers
  const clearPressTimer = () => {
    if (pressRef.current.timer != null) {
      window.clearTimeout(pressRef.current.timer);
      pressRef.current.timer = null;
    }
  };

  const handleCardPointerDown = (
    e: React.PointerEvent<HTMLButtonElement>,
    stu: Student,
  ) => {
    clearPressTimer();
    pressRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      triggered: false,
      timer: window.setTimeout(() => {
        pressRef.current.triggered = true;
        if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
          try {
            navigator.vibrate(20);
          } catch {
            // Ignore
          }
        }
        setMemoStudent(stu);
        setMemoDraft(activeItem?.memos[stu.id] || '');
      }, 420),
    };
  };

  const handleCardPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (pressRef.current.timer == null) return;
    if (
      Math.abs(e.clientX - pressRef.current.startX) > 10 ||
      Math.abs(e.clientY - pressRef.current.startY) > 10
    ) {
      clearPressTimer();
    }
  };

  const handleSaveMemo = () => {
    if (!memoStudent) return;
    const trimmed = memoDraft.trim();
    updateActiveItem((item) => {
      const nextMemos = { ...item.memos };
      if (trimmed) nextMemos[memoStudent.id] = trimmed;
      else delete nextMemos[memoStudent.id];
      return { ...item, memos: nextMemos };
    });
    setMemoStudent(null);
  };

  // Copy text generation for KakaoTalk class chat
  const unsubmittedListText = useMemo(() => {
    return targetStudents
      .map((stu, idx) => ({ stu, num: classNumberMap.get(stu.id) ?? idx + 1 }))
      .filter(({ stu }) => !submittedSet.has(stu.id))
      .map(({ stu, num }) => {
        const clean = cleanStudentDisplayName(stu.name) || stu.name;
        if (nameFormat === 'num_only') return `${num}번`;
        if (nameFormat === 'name_only') return clean;
        return `${num}번 ${clean}`;
      })
      .join(', ');
  }, [targetStudents, classNumberMap, submittedSet, nameFormat]);

  const chatAnnouncementText = useMemo(() => {
    if (!activeItem) return '';
    const lines = [`[${activeClass?.name || ''} ${activeItem.title} 미제출 안내]`];
    if (activeItem.deadline) {
      lines.push(`마감: ${activeItem.deadline}`);
    }
    lines.push('');
    if (unsubmittedStudents.length === 0) {
      lines.push('모두 제출 완료했습니다! 감사합니다.');
    } else {
      lines.push(
        `아직 제출하지 않은 학생(총 ${unsubmittedStudents.length}명)은 잊지 말고 제출해 주세요.`,
      );
      lines.push('');
      lines.push(`▶ 미제출자: ${unsubmittedListText}`);
    }
    return lines.join('\n');
  }, [activeItem, activeClass, unsubmittedStudents.length, unsubmittedListText]);

  useEffect(() => {
    const onBack = (e: Event) => {
      if (memoStudent) {
        e.preventDefault();
        setMemoStudent(null);
      } else if (sendChoiceOpen) {
        e.preventDefault();
        setSendChoiceOpen(false);
      } else if (copyOpen) {
        e.preventDefault();
        setCopyOpen(false);
      } else if (createOpen) {
        e.preventDefault();
        resetCreateModal();
      } else if (editingTargets) {
        e.preventDefault();
        setEditingTargets(false);
      }
    };
    window.addEventListener('app-back', onBack);
    return () => window.removeEventListener('app-back', onBack);
  }, [memoStudent, sendChoiceOpen, copyOpen, createOpen, editingTargets]);

  const copyToClipboard = async (text: string, label: string) => {
    const ok = await copyTextNative(text);
    if (ok) {
      showToast(`${label} 복사 완료!`);
      setCopyOpen(false);
    } else {
      window.prompt('아래 내용을 복사해 주세요:', text);
    }
  };

  const handleDispatchUnsubmitted = (targetAudience: SendAudience) => {
    if (!activeItem || unsubmittedStudents.length === 0) return;
    const deadlineSuffix = activeItem.deadline ? ` (마감: ${activeItem.deadline})` : '';
    const customBody =
      targetAudience === 'student'
        ? `{호칭}, ‘${activeItem.title}’ 아직 제출 안 했어! 잊지 말고 제출해.${deadlineSuffix}`
        : targetAudience === 'both'
          ? `안녕하세요, {이름} 학생·학부모님. ‘${activeItem.title}’ 미제출 안내드립니다. 확인 부탁드립니다.${deadlineSuffix}`
          : `안녕하세요, {이름} 학생 학부모님. ‘${activeItem.title}’ 미제출 안내드립니다. 확인 부탁드립니다.${deadlineSuffix}`;

    setSendChoiceOpen(false);
    onSendUnsubmitted({
      audience: targetAudience,
      studentIds: unsubmittedStudents.map((s) => s.id),
      customBody,
    });
  };

  if (classStudents.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#D6CEBC] bg-[#FFFDF9] px-4 py-14 text-center">
        <Users className="mb-2 h-8 w-8 text-[#B7AE9B]" />
        <p className="text-sm font-bold text-[#1F1D1A]">등록된 학생이 없습니다</p>
        <p className="mt-1 text-xs text-[#78716C]">
          설정 ➔ 반·학생 명단 관리에서 학생을 먼저 등록해 주세요.
        </p>
        <button
          type="button"
          onClick={onGoToStudents}
          className="mt-4 rounded-lg bg-[#1F1D1A] px-4 py-2 text-xs font-bold text-[#F7F3EB]"
        >
          명단 등록하러 가기
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-3 pb-36">
      {toast && (
        <div className="rounded-lg border border-[#BDD5C9] bg-[#E8F3EE] px-3 py-2 text-xs font-bold text-[#1F513F]">
          {toast}
        </div>
      )}

      {/* Top Item Selector + New Item Button */}
      <div className="flex items-center gap-1.5">
        {classCollections.length > 0 ? (
          <select
            value={activeItem?.id || ''}
            onChange={(e) => setActiveItemId(e.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-[#DDD4BF] bg-[#FFFDF9] px-3 py-2 text-xs font-bold text-[#1F1D1A] focus:border-[#B45309] focus:outline-none"
          >
            {classCollections.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
          </select>
        ) : (
          <div className="min-w-0 flex-1 rounded-lg border border-dashed border-[#D6CEBC] bg-[#FFFDF9] px-3 py-2 text-xs text-[#8C8478]">
            수합 안건을 추가해 주세요
          </div>
        )}

        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#1F1D1A] px-3 py-2 text-xs font-bold text-[#F7F3EB] hover:bg-[#34302B]"
        >
          <Plus className="h-3.5 w-3.5" /> 새 안건
        </button>

        {activeItem && (
          <button
            type="button"
            onClick={handleDeleteActiveItem}
            title="현재 안건 삭제"
            className="shrink-0 rounded-lg border border-[#E5DEC9] bg-[#FFFDF9] p-2 text-[#78716C] hover:bg-[#FBF0E6] hover:text-[#9A3412]"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        )}
      </div>

      {!activeItem ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#D6CEBC] bg-[#FFFDF9] px-4 py-14 text-center">
          <ClipboardCheck className="mb-2 h-9 w-9 text-[#B7AE9B]" />
          <p className="text-sm font-bold text-[#1F1D1A]">진행 중인 수합 안건이 없습니다</p>
          <p className="mt-1 text-xs leading-relaxed text-[#78716C]">
            현장체험학습 신청서, 가정통신문, 과제 등을 추가하고
            <br />
            미제출자만 골라 바로 문자를 보내보세요!
          </p>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#B45309] px-4 py-2.5 text-xs font-bold text-[#FFFBF2]"
          >
            <Plus className="h-4 w-4" /> 첫 안건 만들기
          </button>
        </div>
      ) : (
        <>
          {/* Compact 1-Row Progress Summary */}
          <div className="rounded-xl border border-[#E5DEC9] bg-[#FFFDF9] px-3.5 py-2.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-bold text-[#1F513F]">완료 {submittedCount}</span>
                <span className="text-[#CFC7B6]">·</span>
                <span className="font-bold text-[#B45309]">
                  미제출 {unsubmittedStudents.length}
                </span>
                {isSubsetItem && (
                  <span className="rounded bg-[#F1EADD] px-1.5 py-0.5 text-[10px] font-bold text-[#57534E]">
                    일부 {targetStudents.length}/{classStudents.length}명
                  </span>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <span className="font-mono font-bold text-[#1F1D1A] tabular-nums">
                  {completionPct}%
                </span>
                <button
                  type="button"
                  onClick={() => setEditingTargets((prev) => !prev)}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-bold transition ${
                    editingTargets
                      ? 'bg-[#B45309] text-[#FFFBF2]'
                      : 'border border-[#DDD4BF] bg-[#F7F3EB] text-[#57534E] hover:bg-[#EFE9DC]'
                  }`}
                >
                  <SlidersHorizontal className="h-3 w-3" />
                  {editingTargets ? '편집 완료' : '대상 편집'}
                </button>
              </div>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#EFE9DC]">
              <div
                className="h-full bg-[#1F513F] transition-all duration-300"
                style={{ width: `${completionPct}%` }}
              />
            </div>
            {activeItem.deadline && (
              <p className="mt-1.5 text-[11px] text-[#78716C]">
                마감: {activeItem.deadline}
              </p>
            )}
          </div>

          {editingTargets && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[#E6C7AA] bg-[#FBF0E6] px-3 py-2 text-[11px] text-[#9A3412]">
              <span className="font-bold">
                대상자 편집 중 · 현재 {targetStudents.length}/{classStudents.length}명 대상
              </span>
              <div className="flex shrink-0 items-center gap-2">
                {isSubsetItem && (
                  <button
                    type="button"
                    onClick={handleSetAllTargets}
                    className="font-bold underline"
                  >
                    전체 대상으로
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setEditingTargets(false)}
                  className="rounded bg-[#9A3412] px-2 py-0.5 font-bold text-[#FFFBF2]"
                >
                  완료
                </button>
              </div>
            </div>
          )}

          {/* Quick Number Check Bar */}
          <form onSubmit={handleQuickNumberSubmit} className="flex items-center gap-1.5">
            <input
              type="text"
              inputMode="numeric"
              value={quickNums}
              onChange={(e) => setQuickNums(e.target.value)}
              placeholder={
                editingTargets
                  ? '대상자 번호 토글 (예: 1 5 12)'
                  : '빠른 번호 체크 (예: 1 5 12)'
              }
              className="min-w-0 flex-1 rounded-lg border border-[#DDD4BF] bg-[#FFFDF9] px-3 py-2 text-xs text-[#1F1D1A] focus:border-[#1F513F] focus:outline-none"
            />
            <button
              type="submit"
              className={`shrink-0 rounded-lg px-3 py-2 text-xs font-bold text-[#FFFBF2] ${
                editingTargets
                  ? 'bg-[#B45309] hover:bg-[#9A3412]'
                  : 'bg-[#1F513F] hover:bg-[#173F31]'
              }`}
            >
              {editingTargets ? '대상 토글' : '제출 토글'}
            </button>
          </form>

          {editingTargets ? (
            <>
              {/* 4-Column Target Editing Grid */}
              <div className="grid grid-cols-4 gap-1.5">
                {classStudents.map((stu, idx) => {
                  const num = classNumberMap.get(stu.id) ?? idx + 1;
                  const displayName = cleanStudentDisplayName(stu.name) || stu.name;
                  const included = !targetIdSet || targetIdSet.has(stu.id);
                  return (
                    <button
                      key={stu.id}
                      type="button"
                      onClick={() => toggleTargetStudent(stu.id)}
                      className={`relative flex flex-col justify-between gap-1 rounded-lg px-2 py-2 text-left transition select-none active:scale-[0.97] ${
                        included
                          ? 'border-[1.5px] border-[#1F1D1A] bg-[#FFFDF9]'
                          : 'border border-dashed border-[#D6CEBC] bg-[#F4EFE4] opacity-55'
                      }`}
                    >
                      <div className="flex w-full items-center justify-between">
                        <span className="font-mono text-[11px] text-[#78716C] tabular-nums">
                          {String(num).padStart(2, '0')}
                        </span>
                        {included ? (
                          <span className="flex h-3.5 w-3.5 items-center justify-center rounded-sm bg-[#1F1D1A] text-[#F7F3EB]">
                            <Check className="h-2.5 w-2.5 stroke-[3]" />
                          </span>
                        ) : (
                          <span className="text-[10px] font-bold text-[#A8A29E]">제외</span>
                        )}
                      </div>
                      <div className="truncate text-[13px] font-bold tracking-tight text-[#1F1D1A]">
                        {displayName}
                      </div>
                      <div
                        className={`truncate text-[10px] font-medium ${
                          included ? 'text-[#1F513F]' : 'text-[#8C8478]'
                        }`}
                      >
                        {included ? '수합 대상' : '해당 없음'}
                      </div>
                    </button>
                  );
                })}
              </div>
              <p className="text-center text-[11px] text-[#8C8478]">
                학생 카드를 눌러 이 안건의 수합 대상에 포함하거나 제외하세요.
              </p>
            </>
          ) : (
            <>
              {/* Filter & Bulk Toggle Row */}
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-1">
                  {(
                    [
                      { key: 'all', label: `대상 ${targetStudents.length}` },
                      { key: 'unsubmitted', label: `미제출 ${unsubmittedStudents.length}` },
                      { key: 'submitted', label: `완료 ${submittedCount}` },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setFilter(item.key)}
                      className={`rounded px-2.5 py-1 text-[11px] transition ${
                        filter === item.key
                          ? 'bg-[#1F1D1A] font-bold text-[#F7F3EB]'
                          : 'border border-[#DDD4BF] bg-[#FFFDF9] font-medium text-[#78716C]'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                <div className="flex shrink-0 items-center gap-2 text-[11px]">
                  <button
                    type="button"
                    onClick={handleMarkAllSubmitted}
                    className="font-bold text-[#1F513F] hover:underline"
                  >
                    전체완료
                  </button>
                  <button
                    type="button"
                    onClick={handleResetAll}
                    className="font-medium text-[#78716C] hover:underline"
                  >
                    초기화
                  </button>
                </div>
              </div>

              {/* 4-Column Student Checklist Grid */}
              {targetStudents.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#D6CEBC] bg-[#FFFDF9] px-4 py-10 text-center">
                  <p className="text-xs font-bold text-[#1F1D1A]">
                    선택된 수합 대상 학생이 없습니다.
                  </p>
                  <button
                    type="button"
                    onClick={() => setEditingTargets(true)}
                    className="mt-3 rounded-lg bg-[#1F1D1A] px-3.5 py-2 text-xs font-bold text-[#F7F3EB]"
                  >
                    대상 학생 선택하기
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-4 gap-1.5">
                  {displayedStudents.map(({ stu, num, submitted }) => {
                    const displayName = cleanStudentDisplayName(stu.name) || stu.name;
                    const memo = activeItem.memos[stu.id];
                    return (
                      <button
                        key={stu.id}
                        type="button"
                        onPointerDown={(e) => handleCardPointerDown(e, stu)}
                        onPointerMove={handleCardPointerMove}
                        onPointerUp={clearPressTimer}
                        onPointerCancel={clearPressTimer}
                        onContextMenu={(e) => e.preventDefault()}
                        onClick={() => {
                          if (pressRef.current.triggered) {
                            pressRef.current.triggered = false;
                            return;
                          }
                          toggleSubmitted(stu.id);
                        }}
                        className={`relative flex flex-col justify-between gap-1 rounded-lg px-2 py-2 text-left transition select-none active:scale-[0.97] ${
                          submitted
                            ? 'border-[1.5px] border-[#1F513F] bg-[#E3EFEA]'
                            : 'border border-[#E5DEC9] bg-[#FFFDF9] hover:border-[#C7BFA9]'
                        }`}
                      >
                        <div className="flex w-full items-center justify-between">
                          <span
                            className={`font-mono text-[11px] tabular-nums ${
                              submitted ? 'text-[#1F513F]' : 'text-[#A8A29E]'
                            }`}
                          >
                            {String(num).padStart(2, '0')}
                          </span>

                          {submitted ? (
                            <span className="flex h-3.5 w-3.5 items-center justify-center rounded-sm bg-[#1F513F] text-[#FFFBF2]">
                              <Check className="h-2.5 w-2.5 stroke-[3]" />
                            </span>
                          ) : (
                            <span className="flex h-3.5 w-3.5 items-center justify-center rounded-sm border border-[#D4A78B] bg-[#FBF0E6] text-[10px] font-extrabold text-[#B45309]">
                              !
                            </span>
                          )}
                        </div>

                        <div className="truncate text-[13px] font-bold tracking-tight text-[#1F1D1A]">
                          {displayName}
                        </div>

                        <div
                          className={`truncate text-[10px] font-medium ${
                            memo
                              ? 'text-[#9A3412]'
                              : submitted
                                ? 'text-[#1F513F]'
                                : 'text-[#8C8478]'
                          }`}
                        >
                          {memo || (submitted ? '제출완료' : '미제출')}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              <p className="text-center text-[11px] text-[#8C8478]">
                짧게 터치: 제출 전환 · 길게 누르기: 학생별 메모(결석·내일 제출 등)
              </p>
            </>
          )}

          {/* Sticky Bottom Action Bar (hidden while keyboard is open so it never covers inputs) */}
          {!keyboardOpen && (
            <div className="fixed right-0 bottom-14 left-0 z-20 mx-auto max-w-lg border-t border-[#E5DEC9] bg-[#F1EADD]/95 px-4 py-2.5 backdrop-blur-sm">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCopyOpen(true)}
                  className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[#DDD4BF] bg-[#FFFDF9] px-3.5 py-3 text-xs font-bold text-[#1F1D1A] hover:bg-[#F7F3EB]"
                >
                  <Copy className="h-4 w-4 text-[#57534E]" />
                  단톡방 복사
                </button>

                <button
                  type="button"
                  disabled={unsubmittedStudents.length === 0}
                  onClick={() => setSendChoiceOpen(true)}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#B45309] py-3 text-xs font-bold text-[#FFFBF2] transition hover:bg-[#9A3412] active:scale-[0.98] disabled:bg-[#CFC7B6] disabled:text-[#8C8478]"
                >
                  <Send className="h-4 w-4" />
                  {unsubmittedStudents.length === 0
                    ? '모두 제출 완료!'
                    : `미제출 ${unsubmittedStudents.length}명 문자 보내기`}
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* Create New Collection Item Modal (top-aligned so keyboard never covers it) */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-[#1F1D1A]/55 p-4 pt-8 sm:items-center sm:pt-4">
          <div className="w-full max-w-md rounded-2xl border border-[#DDD4BF] bg-[#F7F3EB] p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between border-b border-[#E5DEC9] pb-2.5">
              <h3 className="text-base font-bold text-[#1F1D1A]">새 수합 안건 만들기</h3>
              <button
                type="button"
                onClick={resetCreateModal}
                className="rounded-md p-1 text-[#78716C] hover:bg-[#EAE3D2]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-bold text-[#57534E]">
                  안건 제목 *
                </label>
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="예: 2학기 현장체험학습 참가 신청서"
                  className="w-full rounded-lg border border-[#DDD4BF] bg-[#FFFDF9] px-3 py-2.5 text-sm text-[#1F1D1A] focus:border-[#B45309] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-[#57534E]">
                  마감 기한 (선택)
                </label>
                <input
                  type="text"
                  value={newDeadline}
                  onChange={(e) => setNewDeadline(e.target.value)}
                  placeholder="예: 이번 주 금요일 종례 전까지"
                  className="w-full rounded-lg border border-[#DDD4BF] bg-[#FFFDF9] px-3 py-2.5 text-sm text-[#1F1D1A] focus:border-[#B45309] focus:outline-none"
                />
              </div>

              {/* Target Scope Toggle */}
              <div>
                <label className="mb-1 block text-xs font-bold text-[#57534E]">
                  수합 대상
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setNewTargetMode('all')}
                    className={`rounded-lg py-2 text-xs font-bold transition ${
                      newTargetMode === 'all'
                        ? 'bg-[#1F1D1A] text-[#F7F3EB]'
                        : 'border border-[#DDD4BF] bg-[#FFFDF9] text-[#57534E]'
                    }`}
                  >
                    전체 학생 ({classStudents.length}명)
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewTargetMode('subset')}
                    className={`rounded-lg py-2 text-xs font-bold transition ${
                      newTargetMode === 'subset'
                        ? 'bg-[#B45309] text-[#FFFBF2]'
                        : 'border border-[#DDD4BF] bg-[#FFFDF9] text-[#57534E]'
                    }`}
                  >
                    일부 대상 선택 ({newTargetIds.length}명)
                  </button>
                </div>
              </div>

              {newTargetMode === 'subset' && (
                <div className="space-y-2 rounded-xl border border-[#DDD4BF] bg-[#FFFDF9] p-3">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      inputMode="numeric"
                      value={newTargetQuickNums}
                      onChange={(e) => setNewTargetQuickNums(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleApplyNewTargetNums();
                        }
                      }}
                      placeholder="번호 입력 (예: 1 3 7 12)"
                      className="min-w-0 flex-1 rounded-lg border border-[#DDD4BF] bg-[#F7F3EB] px-2.5 py-1.5 text-xs text-[#1F1D1A] focus:border-[#B45309] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleApplyNewTargetNums}
                      className="shrink-0 rounded-lg bg-[#1F1D1A] px-2.5 py-1.5 text-xs font-bold text-[#F7F3EB]"
                    >
                      토글
                    </button>
                  </div>

                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold text-[#B45309]">
                      {newTargetIds.length}명 선택됨
                    </span>
                    <div className="flex items-center gap-2 text-[#78716C]">
                      <button
                        type="button"
                        onClick={() => setNewTargetIds(classStudents.map((s) => s.id))}
                        className="font-bold text-[#1F513F] hover:underline"
                      >
                        전체 선택
                      </button>
                      <button
                        type="button"
                        onClick={() => setNewTargetIds([])}
                        className="hover:underline"
                      >
                        선택 해제
                      </button>
                    </div>
                  </div>

                  <div className="grid max-h-44 grid-cols-4 gap-1 overflow-y-auto pt-0.5">
                    {classStudents.map((stu, idx) => {
                      const num = classNumberMap.get(stu.id) ?? idx + 1;
                      const displayName = cleanStudentDisplayName(stu.name) || stu.name;
                      const selected = newTargetIds.includes(stu.id);
                      return (
                        <button
                          key={stu.id}
                          type="button"
                          onClick={() =>
                            setNewTargetIds((prev) =>
                              prev.includes(stu.id)
                                ? prev.filter((id) => id !== stu.id)
                                : [...prev, stu.id],
                            )
                          }
                          className={`rounded-md px-1.5 py-1.5 text-left text-[11px] transition ${
                            selected
                              ? 'border border-[#B45309] bg-[#FBF0E6] font-bold text-[#9A3412]'
                              : 'border border-[#E5DEC9] bg-[#F7F3EB] text-[#57534E]'
                          }`}
                        >
                          <div className="font-mono text-[9px] opacity-75">
                            {String(num).padStart(2, '0')}
                          </div>
                          <div className="truncate">{displayName}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={resetCreateModal}
                className="flex-1 rounded-lg border border-[#DDD4BF] bg-[#F1EADD] py-3 text-sm font-bold text-[#57534E]"
              >
                취소
              </button>
              <button
                type="button"
                disabled={
                  !newTitle.trim() ||
                  (newTargetMode === 'subset' && newTargetIds.length === 0)
                }
                onClick={handleCreateItem}
                className="flex-1 rounded-lg bg-[#B45309] py-3 text-sm font-bold text-[#FFFBF2] disabled:bg-[#CFC7B6]"
              >
                만들기
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Copy Announcement Modal */}
      {copyOpen && activeItem && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-[#1F1D1A]/55 sm:items-center sm:p-4"
          onClick={() => setCopyOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-t-2xl border border-[#DDD4BF] bg-[#F7F3EB] p-5 shadow-2xl sm:rounded-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between border-b border-[#E5DEC9] pb-2.5">
              <h3 className="text-base font-bold text-[#1F1D1A]">학급 단톡방 안내 복사</h3>
              <button
                type="button"
                onClick={() => setCopyOpen(false)}
                className="rounded-md p-1 text-[#78716C] hover:bg-[#EAE3D2]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mb-3 flex items-center gap-1.5">
              {(
                [
                  { key: 'num_name', label: '번호+이름' },
                  { key: 'name_only', label: '이름만' },
                  { key: 'num_only', label: '번호만(익명)' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setNameFormat(opt.key)}
                  className={`rounded-md px-2.5 py-1.5 text-xs transition ${
                    nameFormat === opt.key
                      ? 'bg-[#1F1D1A] font-bold text-[#F7F3EB]'
                      : 'border border-[#DDD4BF] bg-[#FFFDF9] font-medium text-[#57534E]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-lg border border-[#DDD4BF] bg-[#FFFDF9] p-3 text-xs leading-relaxed text-[#1F1D1A]">
              {chatAnnouncementText}
            </div>

            <div className="mt-4 flex gap-2">
              <button
                type="button"
                disabled={!unsubmittedListText}
                onClick={() => copyToClipboard(unsubmittedListText, '미제출 명단')}
                className="flex-1 rounded-lg border border-[#DDD4BF] bg-[#F1EADD] py-3 text-xs font-bold text-[#57534E] disabled:opacity-40"
              >
                명단만 복사
              </button>
              <button
                type="button"
                onClick={() => copyToClipboard(chatAnnouncementText, '안내 문구')}
                className="flex-1 rounded-lg bg-[#1F513F] py-3 text-xs font-bold text-[#FFFBF2]"
              >
                전체 문구 복사
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Audience Choice Modal for Sending SMS to Unsubmitted */}
      {sendChoiceOpen && activeItem && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-[#1F1D1A]/55 sm:items-center sm:p-4"
          onClick={() => setSendChoiceOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-t-2xl border border-[#DDD4BF] bg-[#F7F3EB] p-5 shadow-2xl sm:rounded-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between border-b border-[#E5DEC9] pb-2.5">
              <h3 className="text-base font-bold text-[#1F1D1A]">
                미제출 {unsubmittedStudents.length}명에게 문자 보내기
              </h3>
              <button
                type="button"
                onClick={() => setSendChoiceOpen(false)}
                className="rounded-md p-1 text-[#78716C] hover:bg-[#EAE3D2]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <p className="mb-4 text-xs leading-relaxed text-[#57534E]">
              <strong>‘{activeItem.title}’</strong> 미제출 인원이 발송 화면에 자동 선택되고,
              안내 문구도 미리 채워집니다. 누구에게 보낼까요?
            </p>

            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleDispatchUnsubmitted('student')}
                  className="rounded-xl bg-[#1F513F] py-3.5 text-sm font-bold text-[#FFFBF2] hover:bg-[#173F31]"
                >
                  학생에게
                </button>
                <button
                  type="button"
                  onClick={() => handleDispatchUnsubmitted('parent')}
                  className="rounded-xl bg-[#B45309] py-3.5 text-sm font-bold text-[#FFFBF2] hover:bg-[#9A3412]"
                >
                  학부모에게
                </button>
              </div>
              <button
                type="button"
                onClick={() => handleDispatchUnsubmitted('both')}
                className="w-full rounded-xl bg-[#1F1D1A] py-3.5 text-sm font-bold text-[#F7F3EB] hover:bg-[#34302B]"
              >
                학생 · 학부모 모두에게 보내기
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Per-student Memo Modal (Long-press, top-aligned above keyboard) */}
      {memoStudent && activeItem && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-[#1F1D1A]/55 p-4 pt-12 sm:items-center sm:pt-4"
          onClick={() => setMemoStudent(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[#DDD4BF] bg-[#F7F3EB] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between border-b border-[#E5DEC9] pb-2.5">
              <h3 className="text-base font-bold text-[#1F1D1A]">
                {cleanStudentDisplayName(memoStudent.name) || memoStudent.name} 메모
              </h3>
              <button
                type="button"
                onClick={() => setMemoStudent(null)}
                className="rounded-md p-1 text-[#78716C] hover:bg-[#EAE3D2]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <input
              type="text"
              value={memoDraft}
              onChange={(e) => setMemoDraft(e.target.value)}
              placeholder="예: 내일 제출 예정, 결석, 분실"
              className="w-full rounded-lg border border-[#DDD4BF] bg-[#FFFDF9] px-3 py-2.5 text-sm text-[#1F1D1A] focus:border-[#B45309] focus:outline-none"
            />

            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => setMemoStudent(null)}
                className="flex-1 rounded-lg border border-[#DDD4BF] bg-[#F1EADD] py-2.5 text-sm font-bold text-[#57534E]"
              >
                취소
              </button>
              <button
                type="button"
                onClick={handleSaveMemo}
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
