import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ClipboardPaste,
  Edit3,
  FileUp,
  FolderPlus,
  Pencil,
  Search,
  Smartphone,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import type { ClassGroup, Student } from '../types';
import {
  buildClassNumberMap,
  cleanStudentDisplayName,
  createId,
  sortClassStudents,
} from '../lib/storage';
import { formatPhoneDisplay } from '../lib/phone';
import {
  importFromCsvText,
  mergeRawEntries,
  parseKoreanParentName,
  parseVcfContacts,
  type VcfContact,
} from '../lib/contacts';
import { loadNativePhoneContacts } from '../lib/sms';

interface StudentsTabProps {
  classes: ClassGroup[];
  activeClassId: string;
  onSelectClass: (id: string) => void;
  onChangeClasses: (classes: ClassGroup[]) => void;
  students: Student[];
  onChangeStudents: (students: Student[]) => void;
}

export default function StudentsTab({
  classes,
  activeClassId,
  onSelectClass,
  onChangeClasses,
  students,
  onChangeStudents,
}: StudentsTabProps) {
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Add/Edit Student modal
  const [studentModalOpen, setStudentModalOpen] = useState(false);
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);
  const [stuNumber, setStuNumber] = useState('');
  const [stuName, setStuName] = useState('');
  const [stuPhone, setStuPhone] = useState('');
  const [momPhone, setMomPhone] = useState('');
  const [dadPhone, setDadPhone] = useState('');
  const [memo, setMemo] = useState('');

  // CSV paste modal
  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [csvText, setCsvText] = useState('');

  // VCF / Native phone contact import modal
  const DEFAULT_VCF_KEYWORD = '어머니, 아버지, 엄마, 아빠, 학생';
  const [vcfModalOpen, setVcfModalOpen] = useState(false);
  const [vcfContacts, setVcfContacts] = useState<VcfContact[]>([]);
  const [vcfKeyword, setVcfKeyword] = useState(DEFAULT_VCF_KEYWORD);
  const [vcfMatchClassOnly, setVcfMatchClassOnly] = useState(false);
  const [vcfSelectedIds, setVcfSelectedIds] = useState<string[]>([]);
  const vcfInputRef = useRef<HTMLInputElement>(null);

  // Bulk select & delete mode for student list
  const [selectMode, setSelectMode] = useState(false);
  const [selectedDeleteIds, setSelectedDeleteIds] = useState<string[]>([]);

  // Quick search & missing-phone filter
  const [rosterSearch, setRosterSearch] = useState('');
  const [phoneFilter, setPhoneFilter] = useState<'all' | 'no_student' | 'no_parent'>('all');

  useEffect(() => {
    const onBack = (e: Event) => {
      if (studentModalOpen) {
        e.preventDefault();
        setStudentModalOpen(false);
      } else if (vcfModalOpen) {
        e.preventDefault();
        setVcfModalOpen(false);
      } else if (csvModalOpen) {
        e.preventDefault();
        setCsvModalOpen(false);
      } else if (selectMode) {
        e.preventDefault();
        setSelectMode(false);
        setSelectedDeleteIds([]);
      }
    };
    window.addEventListener('app-back', onBack);
    return () => window.removeEventListener('app-back', onBack);
  }, [studentModalOpen, vcfModalOpen, csvModalOpen, selectMode]);

  const classStudents = useMemo(
    () => sortClassStudents(students.filter((s) => s.classId === activeClassId)),
    [students, activeClassId],
  );

  const classNumberMap = useMemo(
    () => buildClassNumberMap(classStudents),
    [classStudents],
  );

  const classNameSet = useMemo(() => {
    const set = new Set<string>();
    for (const s of classStudents) {
      const clean = cleanStudentDisplayName(s.name);
      if (clean) set.add(clean);
      if (s.name.trim()) set.add(s.name.trim());
    }
    return set;
  }, [classStudents]);

  const filteredVcfContacts = useMemo(() => {
    if (vcfMatchClassOnly && classNameSet.size > 0) {
      return vcfContacts.filter((c) => {
        const parsed = parseKoreanParentName(c.rawName);
        return classNameSet.has(parsed.studentName);
      });
    }
    const terms = vcfKeyword
      .split(',')
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);
    if (terms.length === 0) return vcfContacts;
    return vcfContacts.filter((c) => {
      const hay = `${c.rawName} ${c.phone}`.toLowerCase();
      return terms.some((term) => hay.includes(term));
    });
  }, [vcfContacts, vcfKeyword, vcfMatchClassOnly, classNameSet]);

  const displayedClassStudents = useMemo(() => {
    const q = rosterSearch.trim().toLowerCase();
    return classStudents.filter((s) => {
      if (phoneFilter === 'no_student' && s.studentPhone?.trim()) return false;
      if (phoneFilter === 'no_parent' && (s.momPhone?.trim() || s.dadPhone?.trim())) {
        return false;
      }
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        (s.studentPhone || '').includes(q) ||
        s.momPhone.includes(q) ||
        s.dadPhone.includes(q) ||
        (s.memo || '').toLowerCase().includes(q)
      );
    });
  }, [classStudents, rosterSearch, phoneFilter]);

  const activeClass = classes.find((c) => c.id === activeClassId) || classes[0];

  const showNotice = (type: 'ok' | 'err', text: string) => {
    setNotice({ type, text });
    setTimeout(() => setNotice(null), 4000);
  };

  const openVcfWithParsed = (parsed: VcfContact[]) => {
    setVcfContacts(parsed);
    if (classNameSet.size > 0) {
      const classMatched = parsed.filter((c) =>
        classNameSet.has(parseKoreanParentName(c.rawName).studentName),
      );
      if (classMatched.length > 0) {
        setVcfMatchClassOnly(true);
        setVcfKeyword('');
        setVcfSelectedIds(classMatched.map((c) => c.id));
        return;
      }
    }
    setVcfMatchClassOnly(false);
    const defaultTerms = DEFAULT_VCF_KEYWORD.split(',').map((t) => t.trim().toLowerCase());
    const matched = parsed.filter((c) =>
      defaultTerms.some((t) => c.rawName.toLowerCase().includes(t)),
    );
    setVcfKeyword(DEFAULT_VCF_KEYWORD);
    setVcfSelectedIds(matched.map((c) => c.id));
  };

  const handleVcfFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || '');
      const parsed = parseVcfContacts(text);
      if (parsed.length === 0) {
        showNotice('err', '파일에서 연락처를 찾지 못했습니다. .vcf 파일인지 확인해 주세요.');
        return;
      }
      openVcfWithParsed(parsed);
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  const applyVcfClassMatch = () => {
    setVcfMatchClassOnly(true);
    setVcfKeyword('');
    const matched = vcfContacts.filter((c) =>
      classNameSet.has(parseKoreanParentName(c.rawName).studentName),
    );
    setVcfSelectedIds(matched.map((c) => c.id));
  };

  const applyVcfQuickKeyword = (kw: string) => {
    setVcfMatchClassOnly(false);
    setVcfKeyword(kw);
    const terms = kw
      .split(',')
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);
    const matched =
      terms.length === 0
        ? vcfContacts
        : vcfContacts.filter((c) => {
            const hay = `${c.rawName} ${c.phone}`.toLowerCase();
            return terms.some((t) => hay.includes(t));
          });
    setVcfSelectedIds(matched.map((c) => c.id));
  };

  const toggleVcfSelect = (id: string) => {
    setVcfSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const toggleVcfSelectAllFiltered = () => {
    const filteredIds = filteredVcfContacts.map((c) => c.id);
    const allSelected =
      filteredIds.length > 0 && filteredIds.every((id) => vcfSelectedIds.includes(id));
    if (allSelected) {
      setVcfSelectedIds((prev) => prev.filter((id) => !filteredIds.includes(id)));
    } else {
      setVcfSelectedIds((prev) => Array.from(new Set([...prev, ...filteredIds])));
    }
  };

  const handleImportVcfSelected = () => {
    const chosen = vcfContacts.filter((c) => vcfSelectedIds.includes(c.id));
    if (chosen.length === 0) return;
    const { nextStudents, addedCount, updatedCount } = mergeRawEntries(
      students,
      activeClassId,
      chosen.map((c) => ({ rawName: c.rawName, phone: c.phone })),
    );
    onChangeStudents(nextStudents);
    setVcfModalOpen(false);
    setVcfContacts([]);
    setVcfSelectedIds([]);
    showNotice(
      'ok',
      `연락처 파일 등록 완료! (신규 ${addedCount}명, 업데이트 ${updatedCount}명)`,
    );
  };

  // Class management
  const handleAddClass = () => {
    const name = window.prompt('새 반/그룹 이름을 입력하세요 (예: 2반, 방과후):');
    if (!name?.trim()) return;
    const newClass: ClassGroup = { id: createId('cls'), name: name.trim() };
    onChangeClasses([...classes, newClass]);
    onSelectClass(newClass.id);
  };

  const handleRenameClass = () => {
    if (!activeClass) return;
    const name = window.prompt('반/그룹 이름을 수정하세요:', activeClass.name);
    if (!name?.trim()) return;
    onChangeClasses(
      classes.map((c) => (c.id === activeClass.id ? { ...c, name: name.trim() } : c)),
    );
  };

  const handleDeleteClass = () => {
    if (classes.length <= 1) {
      showNotice('err', '최소 1개의 반/그룹은 남아 있어야 합니다.');
      return;
    }
    if (
      !window.confirm(
        `'${activeClass.name}'과(와) 소속 학생 ${classStudents.length}명을 모두 삭제할까요?`,
      )
    ) {
      return;
    }
    const nextClasses = classes.filter((c) => c.id !== activeClass.id);
    onChangeClasses(nextClasses);
    onChangeStudents(students.filter((s) => s.classId !== activeClass.id));
    onSelectClass(nextClasses[0].id);
  };

  // Native Android phone contacts read with substring search
  const handlePickContacts = async () => {
    try {
      const rawList = await loadNativePhoneContacts();
      const parsed: VcfContact[] = rawList
        .filter((item) => item.rawName && item.phone)
        .map((item, idx) => ({
          id: `native-${idx}`,
          rawName: item.rawName,
          phone: formatPhoneDisplay(item.phone),
        }));
      if (parsed.length === 0) {
        showNotice('err', '휴대폰에서 불러올 연락처가 없습니다.');
        return;
      }
      openVcfWithParsed(parsed);
      setVcfModalOpen(true);
    } catch (err) {
      showNotice(
        'err',
        err instanceof Error ? err.message : '폰 연락처를 불러오지 못했습니다.',
      );
    }
  };

  // CSV import
  const handleImportCsv = () => {
    if (!csvText.trim()) return;
    const { nextStudents, addedCount, updatedCount } = importFromCsvText(
      students,
      activeClassId,
      csvText,
    );
    if (addedCount === 0 && updatedCount === 0) {
      showNotice('err', '인식된 학생/전화번호가 없습니다. 형식을 확인해 주세요.');
      return;
    }
    onChangeStudents(nextStudents);
    setCsvText('');
    setCsvModalOpen(false);
    showNotice('ok', `엑셀/CSV 등록 완료! (신규 ${addedCount}명, 업데이트 ${updatedCount}명)`);
  };

  // Manual student modal
  const openAddStudent = () => {
    setEditingStudent(null);
    setStuNumber('');
    setStuName('');
    setStuPhone('');
    setMomPhone('');
    setDadPhone('');
    setMemo('');
    setStudentModalOpen(true);
  };

  const openEditStudent = (stu: Student) => {
    setEditingStudent(stu);
    setStuNumber(stu.studentNumber ? String(stu.studentNumber) : '');
    setStuName(stu.name);
    setStuPhone(stu.studentPhone || '');
    setMomPhone(stu.momPhone);
    setDadPhone(stu.dadPhone);
    setMemo(stu.memo || '');
    setStudentModalOpen(true);
  };

  const handleSaveStudent = () => {
    if (!stuName.trim()) {
      showNotice('err', '학생 이름을 입력해 주세요.');
      return;
    }
    const parsedNum = parseInt(stuNumber.trim(), 10);
    const validNum = Number.isFinite(parsedNum) && parsedNum > 0 ? parsedNum : undefined;
    const formattedStu = stuPhone.trim() ? formatPhoneDisplay(stuPhone) : '';
    const formattedMom = momPhone.trim() ? formatPhoneDisplay(momPhone) : '';
    const formattedDad = dadPhone.trim() ? formatPhoneDisplay(dadPhone) : '';

    if (editingStudent) {
      onChangeStudents(
        students.map((s) =>
          s.id === editingStudent.id
            ? {
                ...s,
                studentNumber: validNum,
                name: stuName.trim(),
                studentPhone: formattedStu,
                momPhone: formattedMom,
                dadPhone: formattedDad,
                memo: memo.trim() || undefined,
              }
            : s,
        ),
      );
    } else {
      onChangeStudents([
        ...students,
        {
          id: createId('stu'),
          classId: activeClassId,
          studentNumber: validNum,
          name: stuName.trim(),
          studentPhone: formattedStu,
          momPhone: formattedMom,
          dadPhone: formattedDad,
          memo: memo.trim() || undefined,
        },
      ]);
    }
    setStudentModalOpen(false);
  };

  const handleDeleteStudent = (stu: Student) => {
    if (!window.confirm(`'${stu.name}' 학생을 삭제할까요?`)) return;
    onChangeStudents(students.filter((s) => s.id !== stu.id));
  };

  const toggleSelectDeleteId = (id: string) => {
    setSelectedDeleteIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const toggleSelectAllForDelete = () => {
    const visibleIds = displayedClassStudents.map((s) => s.id);
    const allSelected =
      visibleIds.length > 0 && visibleIds.every((id) => selectedDeleteIds.includes(id));
    if (allSelected) {
      setSelectedDeleteIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
    } else {
      setSelectedDeleteIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  };

  const handleBulkDelete = () => {
    const targetIds = selectedDeleteIds.filter((id) =>
      classStudents.some((s) => s.id === id),
    );
    if (targetIds.length === 0) return;
    if (
      !window.confirm(
        `선택한 ${targetIds.length}명의 학생을 '${activeClass?.name}' 명단에서 삭제할까요?`,
      )
    ) {
      return;
    }
    const idSet = new Set(targetIds);
    onChangeStudents(students.filter((s) => !idSet.has(s.id)));
    setSelectedDeleteIds([]);
    setSelectMode(false);
    showNotice('ok', `학생 ${targetIds.length}명을 삭제했습니다.`);
  };

  return (
    <div className="space-y-4 pb-24">
      {notice && (
        <div
          className={`rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
            notice.type === 'ok'
              ? 'border-[#BDD5C9] bg-[#E8F3EE] text-[#1F513F]'
              : 'border-[#E0B8A4] bg-[#FBF0E6] text-[#9A3412]'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Class tabs & manage controls */}
      <div className="flex items-center justify-between gap-2">
        <div className="no-scrollbar flex flex-1 items-center gap-1.5 overflow-x-auto pb-0.5">
          {classes.map((cls) => (
            <button
              key={cls.id}
              type="button"
              onClick={() => {
                onSelectClass(cls.id);
                setSelectedDeleteIds([]);
                setSelectMode(false);
              }}
              className={`shrink-0 rounded-md px-3 py-1.5 text-xs transition ${
                cls.id === activeClassId
                  ? 'bg-[#1F1D1A] font-bold text-[#F7F3EB]'
                  : 'border border-[#DDD4BF] bg-transparent font-medium text-[#78716C]'
              }`}
            >
              {cls.name}
            </button>
          ))}
          <button
            type="button"
            onClick={handleAddClass}
            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-dashed border-[#C7BFA9] px-2.5 py-1.5 text-xs font-semibold text-[#57534E] hover:bg-[#EFE9DC]"
          >
            <FolderPlus className="h-3.5 w-3.5" /> 반 추가
          </button>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={handleRenameClass}
            title="반 이름 변경"
            className="rounded-md p-1.5 text-[#78716C] hover:bg-[#EAE3D2] hover:text-[#1F1D1A]"
          >
            <Pencil className="h-4 w-4" />
          </button>
          {classes.length > 1 && (
            <button
              type="button"
              onClick={handleDeleteClass}
              title="반 삭제"
              className="rounded-md p-1.5 text-[#78716C] hover:bg-[#FBF0E6] hover:text-[#9A3412]"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* 4 Import / Add actions */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <button
          type="button"
          onClick={() => setVcfModalOpen(true)}
          className="flex flex-col items-center justify-center gap-1 rounded-lg bg-[#B45309] px-2 py-3 text-[#FFFBF2] transition hover:bg-[#9A3412] active:scale-[0.98]"
        >
          <FileUp className="h-4 w-4" />
          <span className="text-xs font-bold">연락처 파일(.vcf)</span>
          <span className="text-[10px] text-[#FDE6CE]">***어머니·아버지 검색</span>
        </button>

        <button
          type="button"
          onClick={handlePickContacts}
          className="flex flex-col items-center justify-center gap-1 rounded-lg bg-[#1F513F] px-2 py-3 text-[#FFFBF2] transition hover:bg-[#173F31] active:scale-[0.98]"
        >
          <Smartphone className="h-4 w-4 text-[#FFFBF2]" />
          <span className="text-xs font-bold">폰 연락처 바로 검색</span>
          <span className="text-[10px] text-[#CBE4D8]">어머니·아버지·학생 자동검색</span>
        </button>

        <button
          type="button"
          onClick={() => setCsvModalOpen(true)}
          className="flex flex-col items-center justify-center gap-1 rounded-lg border border-[#E5DEC9] bg-[#FFFDF9] px-2 py-3 text-[#1F1D1A] transition hover:border-[#C7BFA9] active:scale-[0.98]"
        >
          <ClipboardPaste className="h-4 w-4 text-[#1F513F]" />
          <span className="text-xs font-bold">엑셀/CSV</span>
          <span className="text-[10px] text-[#8C8478]">복사·붙여넣기</span>
        </button>

        <button
          type="button"
          onClick={openAddStudent}
          className="flex flex-col items-center justify-center gap-1 rounded-lg border border-[#E5DEC9] bg-[#FFFDF9] px-2 py-3 text-[#1F1D1A] transition hover:border-[#C7BFA9] active:scale-[0.98]"
        >
          <UserPlus className="h-4 w-4 text-[#57534E]" />
          <span className="text-xs font-bold">직접 추가</span>
          <span className="text-[10px] text-[#8C8478]">학생·모·부 입력</span>
        </button>
      </div>

      {/* Student list */}
      <div className="space-y-2">
        {classStudents.length > 0 && (
          <div className="space-y-2">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#8C8478]" />
              <input
                type="text"
                value={rosterSearch}
                onChange={(e) => setRosterSearch(e.target.value)}
                placeholder="학생 이름·전화번호·메모 검색"
                className="w-full rounded-lg border border-[#DDD4BF] bg-[#FFFDF9] py-2 pr-9 pl-9 text-xs text-[#1F1D1A] focus:border-[#B45309] focus:outline-none"
              />
              {rosterSearch && (
                <button
                  type="button"
                  onClick={() => setRosterSearch('')}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-0.5 text-[#8C8478]"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              {(
                [
                  { key: 'all', label: `전체 ${classStudents.length}` },
                  {
                    key: 'no_student',
                    label: `학생번호 없음 ${classStudents.filter((s) => !s.studentPhone?.trim()).length}`,
                  },
                  {
                    key: 'no_parent',
                    label: `학부모번호 없음 ${classStudents.filter((s) => !s.momPhone?.trim() && !s.dadPhone?.trim()).length}`,
                  },
                ] as const
              ).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setPhoneFilter(item.key)}
                  className={`rounded px-2.5 py-1 text-[11px] transition ${
                    phoneFilter === item.key
                      ? 'bg-[#1F1D1A] font-bold text-[#F7F3EB]'
                      : 'border border-[#DDD4BF] bg-[#FFFDF9] font-medium text-[#78716C]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 px-0.5">
          <div className="text-xs font-bold text-[#78716C]">
            {activeClass?.name} 명단 ({displayedClassStudents.length}명)
          </div>

          {classStudents.length > 0 && (
            <div className="flex items-center gap-2 text-xs">
              {selectMode ? (
                <>
                  <button
                    type="button"
                    onClick={toggleSelectAllForDelete}
                    className="font-bold text-[#57534E] hover:underline"
                  >
                    {displayedClassStudents.length > 0 &&
                    displayedClassStudents.every((s) => selectedDeleteIds.includes(s.id))
                      ? '전체 해제'
                      : '전체 선택'}
                  </button>
                  <button
                    type="button"
                    disabled={selectedDeleteIds.length === 0}
                    onClick={handleBulkDelete}
                    className="rounded-md bg-[#9A3412] px-2.5 py-1 text-xs font-bold text-[#FFFBF2] disabled:bg-[#CFC7B6]"
                  >
                    삭제 ({selectedDeleteIds.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectMode(false);
                      setSelectedDeleteIds([]);
                    }}
                    className="font-medium text-[#78716C] hover:text-[#1F1D1A]"
                  >
                    취소
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setSelectMode(true);
                    setSelectedDeleteIds([]);
                  }}
                  className="inline-flex items-center gap-1 font-semibold text-[#9A3412] hover:underline"
                >
                  <Trash2 className="h-3.5 w-3.5" /> 선택 삭제
                </button>
              )}
            </div>
          )}
        </div>

        {classStudents.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#D6CEBC] bg-[#FFFDF9] px-4 py-10 text-center text-xs leading-relaxed text-[#78716C]">
            위 버튼으로 연락처 파일(.vcf)을 불러오거나 학생을 추가해 보세요.
            <br />
            <span className="mt-1 inline-block text-[#8C8478]">
              ‘홍길동’, ‘홍길동어머니’, ‘홍길동아버지’가 한 학생 카드에 자동 병합됩니다.
            </span>
          </div>
        ) : displayedClassStudents.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#D6CEBC] bg-[#FFFDF9] px-4 py-8 text-center text-xs text-[#78716C]">
            조건에 맞는 학생이 없습니다.
          </div>
        ) : (
          <div className="divide-y divide-[#E5DEC9] overflow-hidden rounded-xl border border-[#E5DEC9] bg-[#FFFDF9]">
            {displayedClassStudents.map((stu, idx) => {
              const checked = selectedDeleteIds.includes(stu.id);
              return (
                <div
                  key={stu.id}
                  onClick={selectMode ? () => toggleSelectDeleteId(stu.id) : undefined}
                  className={`flex items-center justify-between gap-3 px-3.5 py-3 transition ${
                    selectMode ? 'cursor-pointer' : ''
                  } ${selectMode && checked ? 'bg-[#FBF0E6]' : ''}`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    {selectMode && (
                      <span
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-sm ${
                          checked
                            ? 'bg-[#9A3412] text-[#FFFBF2]'
                            : 'border border-[#C7BFA9] bg-[#FFFDF9]'
                        }`}
                      >
                        {checked && <Check className="h-3.5 w-3.5" />}
                      </span>
                    )}

                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs tabular-nums text-[#A8A29E]">
                          {String(classNumberMap.get(stu.id) ?? idx + 1).padStart(2, '0')}
                        </span>
                        <span className="text-sm font-bold text-[#1F1D1A]">{stu.name}</span>
                        {stu.memo && (
                          <span className="truncate rounded bg-[#F1EADD] px-1.5 py-0.5 text-[10px] text-[#78716C]">
                            {stu.memo}
                          </span>
                        )}
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-[#57534E]">
                        <span>
                          <strong className="font-bold text-[#1F513F]">학생</strong>{' '}
                          <span className="font-mono">{stu.studentPhone || '-'}</span>
                        </span>
                        <span>
                          <strong className="font-bold text-[#B45309]">모</strong>{' '}
                          <span className="font-mono">{stu.momPhone || '-'}</span>
                        </span>
                        <span>
                          <strong className="font-bold text-[#78716C]">부</strong>{' '}
                          <span className="font-mono">{stu.dadPhone || '-'}</span>
                        </span>
                      </div>
                    </div>
                  </div>

                  {!selectMode && (
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => openEditStudent(stu)}
                        className="rounded-md p-2 text-[#78716C] hover:bg-[#F1EADD] hover:text-[#1F1D1A]"
                      >
                        <Edit3 className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteStudent(stu)}
                        className="rounded-md p-2 text-[#78716C] hover:bg-[#FBF0E6] hover:text-[#9A3412]"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Add / Edit Student Modal */}
      {studentModalOpen && (
        <div className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-[#1F1D1A]/55 p-4 pt-6 sm:items-center">
          <div className="w-full max-w-md rounded-2xl border border-[#DDD4BF] bg-[#F7F3EB] p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between border-b border-[#E5DEC9] pb-2.5">
              <h3 className="text-base font-bold text-[#1F1D1A]">
                {editingStudent ? '학생 정보 수정' : '학생 추가'}
              </h3>
              <button
                type="button"
                onClick={() => setStudentModalOpen(false)}
                className="rounded-md p-1 text-[#78716C] hover:bg-[#EAE3D2]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div className="grid grid-cols-[84px_1fr] gap-2">
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#57534E]">
                    번호 (선택)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={99}
                    value={stuNumber}
                    onChange={(e) => setStuNumber(e.target.value)}
                    placeholder="자동"
                    className="w-full rounded-lg border border-[#DDD4BF] bg-[#FFFDF9] px-3 py-2.5 font-mono text-sm text-[#1F1D1A] focus:border-[#B45309] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#57534E]">
                    학생 이름 *
                  </label>
                  <input
                    type="text"
                    value={stuName}
                    onChange={(e) => setStuName(e.target.value)}
                    placeholder="예: 홍길동"
                    className="w-full rounded-lg border border-[#DDD4BF] bg-[#FFFDF9] px-3 py-2.5 text-sm text-[#1F1D1A] focus:border-[#B45309] focus:outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#1F513F]">
                  학생 본인 연락처 (선택)
                </label>
                <input
                  type="tel"
                  value={stuPhone}
                  onChange={(e) => setStuPhone(e.target.value)}
                  placeholder="010-0000-1111"
                  className="w-full rounded-lg border border-[#DDD4BF] bg-[#FFFDF9] px-3 py-2.5 font-mono text-sm text-[#1F1D1A] focus:border-[#1F513F] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#B45309]">
                  엄마 연락처 (학부모 대표)
                </label>
                <input
                  type="tel"
                  value={momPhone}
                  onChange={(e) => setMomPhone(e.target.value)}
                  placeholder="010-1234-5678"
                  className="w-full rounded-lg border border-[#DDD4BF] bg-[#FFFDF9] px-3 py-2.5 font-mono text-sm text-[#1F1D1A] focus:border-[#B45309] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#78716C]">
                  아빠 연락처 (선택)
                </label>
                <input
                  type="tel"
                  value={dadPhone}
                  onChange={(e) => setDadPhone(e.target.value)}
                  placeholder="010-9876-5432"
                  className="w-full rounded-lg border border-[#DDD4BF] bg-[#FFFDF9] px-3 py-2.5 font-mono text-sm text-[#1F1D1A] focus:border-[#B45309] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#57534E]">
                  메모 (선택)
                </label>
                <input
                  type="text"
                  value={memo}
                  onChange={(e) => setMemo(e.target.value)}
                  placeholder="예: 셔틀 2호차"
                  className="w-full rounded-lg border border-[#DDD4BF] bg-[#FFFDF9] px-3 py-2.5 text-sm text-[#1F1D1A] focus:border-[#B45309] focus:outline-none"
                />
              </div>
            </div>

            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={() => setStudentModalOpen(false)}
                className="flex-1 rounded-lg border border-[#DDD4BF] bg-[#F1EADD] py-3 text-sm font-bold text-[#57534E]"
              >
                취소
              </button>
              <button
                type="button"
                onClick={handleSaveStudent}
                className="flex-1 rounded-lg bg-[#B45309] py-3 text-sm font-bold text-[#FFFBF2]"
              >
                저장
              </button>
            </div>
          </div>
        </div>
      )}

      {/* VCF Import Modal */}
      {vcfModalOpen && (
        <div className="fixed inset-0 z-40 flex items-end justify-center bg-[#1F1D1A]/55 sm:items-center sm:p-4">
          <div className="flex max-h-[88vh] w-full max-w-md flex-col rounded-t-2xl border border-[#DDD4BF] bg-[#F7F3EB] p-5 shadow-2xl sm:rounded-2xl">
            <div className="mb-3 flex items-center justify-between border-b border-[#E5DEC9] pb-2.5">
              <h3 className="text-base font-bold text-[#1F1D1A]">연락처 파일(.vcf) 불러오기</h3>
              <button
                type="button"
                onClick={() => setVcfModalOpen(false)}
                className="rounded-md p-1 text-[#78716C] hover:bg-[#EAE3D2]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {vcfContacts.length === 0 ? (
              <div className="space-y-3">
                <div className="rounded-lg border border-[#E5DEC9] bg-[#FFFDF9] p-3.5 text-xs leading-relaxed text-[#57534E]">
                  <p className="mb-1.5 font-bold text-[#1F1D1A]">
                    폰에서 연락처 파일(.vcf) 내보내는 법
                  </p>
                  <p>
                    • <strong>삼성 연락처:</strong> 좌측 메뉴(≡) ➔ 연락처 관리 ➔ 연락처 가져오기
                    또는 내보내기 ➔ <strong>내보내기</strong> (내장 저장공간)
                  </p>
                  <p className="mt-1">
                    • <strong>구글 연락처:</strong> 하단 정리(수정 및 관리) ➔{' '}
                    <strong>파일로 내보내기</strong>
                  </p>
                  <p className="mt-2 text-[11px] font-medium text-[#1F513F]">
                    띄어쓰기 없는 ‘홍길동어머니’, ‘홍길동아버지’와 학생 본인 번호(‘홍길동’)를
                    자동으로 한 학생 카드에 분류·병합합니다. (서버 전송 없음)
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => vcfInputRef.current?.click()}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#B45309] py-3.5 text-sm font-bold text-[#FFFBF2] hover:bg-[#9A3412]"
                >
                  <FileUp className="h-4 w-4" /> .vcf 파일 선택하기
                </button>
                <input
                  ref={vcfInputRef}
                  type="file"
                  accept=".vcf,text/vcard,text/x-vcard"
                  onChange={handleVcfFileChange}
                  className="hidden"
                />
              </div>
            ) : (
              <>
                <div className="space-y-2 pb-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#8C8478]" />
                    <input
                      type="text"
                      value={vcfKeyword}
                      onChange={(e) => {
                        setVcfMatchClassOnly(false);
                        setVcfKeyword(e.target.value);
                      }}
                      placeholder="포함할 단어 입력 (쉼표로 여러 개: 어머니, 아버지)"
                      className="w-full rounded-lg border border-[#DDD4BF] bg-[#FFFDF9] py-2 pr-3 pl-9 text-xs text-[#1F1D1A] focus:border-[#B45309] focus:outline-none"
                    />
                  </div>

                  <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
                    {classNameSet.size > 0 && (
                      <button
                        type="button"
                        onClick={applyVcfClassMatch}
                        className={`shrink-0 rounded px-2.5 py-1 text-[11px] font-bold ${
                          vcfMatchClassOnly
                            ? 'bg-[#1F513F] text-[#FFFBF2]'
                            : 'border border-[#1F513F]/40 bg-[#E8F3EE] text-[#1F513F]'
                        }`}
                      >
                        우리 반 자동 매칭
                      </button>
                    )}
                    {[
                      { label: '기본 (부모·학생)', kw: DEFAULT_VCF_KEYWORD },
                      { label: '어머니·아버지', kw: '어머니, 아버지' },
                      { label: '학생만', kw: '학생' },
                      { label: '전체 보기', kw: '' },
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => applyVcfQuickKeyword(preset.kw)}
                        className={`shrink-0 rounded px-2.5 py-1 text-[11px] font-bold ${
                          !vcfMatchClassOnly && vcfKeyword === preset.kw
                            ? 'bg-[#1F1D1A] text-[#F7F3EB]'
                            : 'border border-[#DDD4BF] bg-[#FFFDF9] text-[#57534E]'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center justify-between pt-1 text-xs">
                    <span className="text-[#78716C]">
                      전체 {vcfContacts.length}건 중{' '}
                      <strong className="text-[#1F1D1A]">{filteredVcfContacts.length}건</strong>{' '}
                      (선택 <strong className="text-[#B45309]">{vcfSelectedIds.length}건</strong>)
                    </span>
                    <button
                      type="button"
                      onClick={toggleVcfSelectAllFiltered}
                      className="font-bold text-[#9A3412] hover:underline"
                    >
                      검색결과 전체 선택/해제
                    </button>
                  </div>
                </div>

                <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto border-y border-[#E5DEC9] py-2">
                  {filteredVcfContacts.length === 0 ? (
                    <p className="py-8 text-center text-xs text-[#8C8478]">
                      해당 단어가 포함된 연락처가 없습니다.
                    </p>
                  ) : (
                    filteredVcfContacts.map((c) => {
                      const checked = vcfSelectedIds.includes(c.id);
                      const parsed = parseKoreanParentName(c.rawName);
                      const roleStyle =
                        parsed.role === 'student'
                          ? 'bg-[#E3EFEA] text-[#1F513F]'
                          : parsed.role === 'dad'
                            ? 'bg-[#EAE4D5] text-[#57534E]'
                            : 'bg-[#F4E6CE] text-[#9A3412]';
                      const roleLabel =
                        parsed.role === 'student' ? '학생' : parsed.role === 'dad' ? '부' : '모';

                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => toggleVcfSelect(c.id)}
                          className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left transition ${
                            checked
                              ? 'border border-[#B45309] bg-[#F4E6CE]'
                              : 'border border-[#E5DEC9] bg-[#FFFDF9]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-xs font-bold text-[#1F1D1A]">
                                {c.rawName}
                              </span>
                              <span
                                className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold ${roleStyle}`}
                              >
                                {parsed.studentName} ({roleLabel})
                              </span>
                            </div>
                            <div className="mt-0.5 font-mono text-[11px] text-[#78716C]">
                              {c.phone}
                            </div>
                          </div>
                          <span
                            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-sm ${
                              checked
                                ? 'bg-[#B45309] text-[#FFFBF2]'
                                : 'border border-[#C7BFA9] bg-[#FFFDF9]'
                            }`}
                          >
                            {checked && <Check className="h-3.5 w-3.5" />}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>

                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setVcfContacts([]);
                      setVcfSelectedIds([]);
                    }}
                    className="rounded-lg border border-[#DDD4BF] bg-[#F1EADD] px-3.5 py-3 text-xs font-bold text-[#57534E]"
                  >
                    다른 파일
                  </button>
                  <button
                    type="button"
                    disabled={vcfSelectedIds.length === 0}
                    onClick={handleImportVcfSelected}
                    className="flex-1 rounded-lg bg-[#B45309] py-3 text-sm font-bold text-[#FFFBF2] disabled:bg-[#CFC7B6]"
                  >
                    선택한 {vcfSelectedIds.length}건 일괄 등록
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* CSV Paste Modal */}
      {csvModalOpen && (
        <div className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-[#1F1D1A]/55 p-4 pt-6 sm:items-center">
          <div className="w-full max-w-md rounded-2xl border border-[#DDD4BF] bg-[#F7F3EB] p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between border-b border-[#E5DEC9] pb-2.5">
              <h3 className="text-base font-bold text-[#1F1D1A]">엑셀 / CSV 붙여넣기</h3>
              <button
                type="button"
                onClick={() => setCsvModalOpen(false)}
                className="rounded-md p-1 text-[#78716C] hover:bg-[#EAE3D2]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <p className="mb-2 text-xs leading-relaxed text-[#57534E]">
              <strong>이름만</strong> 또는 <strong>번호, 이름</strong>으로 출석부를 먼저 등록하거나,{' '}
              <strong>이름, 학생, 엄마, 아빠 번호</strong>를 함께 붙여넣으세요. (쉼표·탭 구분)
            </p>
            <textarea
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              rows={6}
              placeholder={
                '1, 홍길동\n2, 김영희\n김철수, 010-0000-1111, 010-1111-2222, 010-3333-4444'
              }
              className="w-full rounded-lg border border-[#DDD4BF] bg-[#FFFDF9] p-3 font-mono text-xs text-[#1F1D1A] focus:border-[#1F513F] focus:outline-none"
            />

            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => setCsvModalOpen(false)}
                className="flex-1 rounded-lg border border-[#DDD4BF] bg-[#F1EADD] py-3 text-sm font-bold text-[#57534E]"
              >
                취소
              </button>
              <button
                type="button"
                onClick={handleImportCsv}
                className="flex-1 rounded-lg bg-[#1F513F] py-3 text-sm font-bold text-[#FFFBF2]"
              >
                명단 등록
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
