import { useEffect, useMemo, useState } from 'react';
import { Edit3, Plus, Trash2, X } from 'lucide-react';
import type { MessageTemplate, SendAudience } from '../types';
import { createId, renderTemplate } from '../lib/storage';
import { getSmsByteLength } from '../lib/sms';

interface TemplatesTabProps {
  templates: MessageTemplate[];
  teacherSignature: string;
  onChangeTemplates: (templates: MessageTemplate[]) => void;
}

const VARIABLES = ['{이름}', '{호칭}', '{사유}', '{날짜}', '{시간}'];

export default function TemplatesTab({
  templates,
  teacherSignature,
  onChangeTemplates,
}: TemplatesTabProps) {
  const [audience, setAudience] = useState<SendAudience>('student');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<MessageTemplate | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');

  useEffect(() => {
    const onBack = (e: Event) => {
      if (modalOpen) {
        e.preventDefault();
        setModalOpen(false);
      }
    };
    window.addEventListener('app-back', onBack);
    return () => window.removeEventListener('app-back', onBack);
  }, [modalOpen]);

  const isStudent = audience === 'student';

  const filteredTemplates = useMemo(
    () =>
      templates.filter((t) =>
        isStudent ? t.audience === 'student' : (t.audience || 'parent') === 'parent',
      ),
    [templates, isStudent],
  );

  const openAdd = () => {
    setEditing(null);
    setTitle('');
    setBody(isStudent ? '{호칭}, ' : '안녕하세요, {이름} 학생 학부모님. ');
    setModalOpen(true);
  };

  const openEdit = (tpl: MessageTemplate) => {
    setEditing(tpl);
    setTitle(tpl.title);
    setBody(tpl.body);
    setModalOpen(true);
  };

  const handleSave = () => {
    if (!title.trim() || !body.trim()) return;
    if (editing) {
      onChangeTemplates(
        templates.map((t) =>
          t.id === editing.id ? { ...t, title: title.trim(), body: body.trim() } : t,
        ),
      );
    } else {
      onChangeTemplates([
        ...templates,
        {
          id: createId('tpl'),
          audience,
          title: title.trim(),
          body: body.trim(),
        },
      ]);
    }
    setModalOpen(false);
  };

  const handleDelete = (tpl: MessageTemplate) => {
    if (filteredTemplates.length <= 1) {
      window.alert('각 대상별로 최소 1개의 문구 템플릿은 남아 있어야 합니다.');
      return;
    }
    if (!window.confirm(`'${tpl.title}' 문구를 삭제할까요?`)) return;
    onChangeTemplates(templates.filter((t) => t.id !== tpl.id));
  };

  return (
    <div className="space-y-3 pb-24">
      {/* Audience filter switch */}
      <div className="grid grid-cols-2 rounded-lg border border-[#DDD4BF] bg-[#EFE9DC] p-1">
        <button
          type="button"
          onClick={() => setAudience('student')}
          className={`rounded-md py-2 text-xs font-bold transition ${
            isStudent
              ? 'bg-[#1F513F] text-[#FFFBF2]'
              : 'text-[#6B645A] hover:text-[#1F1D1A]'
          }`}
        >
          학생용 문구
        </button>
        <button
          type="button"
          onClick={() => setAudience('parent')}
          className={`rounded-md py-2 text-xs font-bold transition ${
            !isStudent
              ? 'bg-[#B45309] text-[#FFFBF2]'
              : 'text-[#6B645A] hover:text-[#1F1D1A]'
          }`}
        >
          학부모용 문구
        </button>
      </div>

      <div className="flex items-center justify-between">
        <p className="text-xs font-bold text-[#78716C]">
          {isStudent ? '학생용' : '학부모용'} 문구 ({filteredTemplates.length}개)
        </p>
        <button
          type="button"
          onClick={openAdd}
          className={`inline-flex items-center gap-1 rounded-lg px-3 py-2 text-xs font-bold text-[#FFFBF2] transition ${
            isStudent ? 'bg-[#1F513F] hover:bg-[#173F31]' : 'bg-[#B45309] hover:bg-[#9A3412]'
          }`}
        >
          <Plus className="h-3.5 w-3.5" /> 새 문구 추가
        </button>
      </div>

      <div className="space-y-2.5">
        {filteredTemplates.map((tpl) => (
          <div
            key={tpl.id}
            className="rounded-xl border border-[#E5DEC9] bg-[#FFFDF9] p-4"
          >
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#1F1D1A]">{tpl.title}</h3>
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => openEdit(tpl)}
                  className="rounded-md p-1.5 text-[#78716C] hover:bg-[#F1EADD] hover:text-[#1F1D1A]"
                >
                  <Edit3 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(tpl)}
                  className="rounded-md p-1.5 text-[#78716C] hover:bg-[#FBF0E6] hover:text-[#9A3412]"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>

            <p className="whitespace-pre-wrap text-xs leading-relaxed text-[#57534E]">
              {tpl.body}
            </p>

            <div className="mt-2.5 rounded-lg border border-[#EAE4D5] bg-[#F7F3EB] px-3 py-2 text-[11px] leading-relaxed text-[#57534E]">
              <span className={`font-bold ${isStudent ? 'text-[#1F513F]' : 'text-[#B45309]'}`}>
                미리보기:{' '}
              </span>
              {renderTemplate(tpl.body, '홍길동', teacherSignature)}
            </div>
          </div>
        ))}
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-[#1F1D1A]/55 p-4 pt-6 sm:items-center">
          <div className="w-full max-w-md rounded-2xl border border-[#DDD4BF] bg-[#F7F3EB] p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between border-b border-[#E5DEC9] pb-2.5">
              <h3 className="text-base font-bold text-[#1F1D1A]">
                {editing ? '문구 수정' : `${isStudent ? '학생용' : '학부모용'} 새 문구`}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-md p-1 text-[#78716C] hover:bg-[#EAE3D2]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-bold text-[#57534E]">
                  문구 제목 *
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={isStudent ? '예: 교무실 호출' : '예: 지각 안내'}
                  className="w-full rounded-lg border border-[#DDD4BF] bg-[#FFFDF9] px-3 py-2.5 text-sm text-[#1F1D1A] focus:border-[#B45309] focus:outline-none"
                />
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-xs font-bold text-[#57534E]">내용 *</label>
                  <div className="flex gap-1">
                    {VARIABLES.map((v) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => setBody((prev) => prev + v)}
                        className="rounded border border-[#DDD4BF] bg-[#FFFDF9] px-2 py-0.5 text-[11px] font-bold text-[#57534E] hover:bg-[#F1EADD]"
                      >
                        +{v}
                      </button>
                    ))}
                  </div>
                </div>
                <textarea
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  rows={4}
                  className="w-full rounded-lg border border-[#DDD4BF] bg-[#FFFDF9] p-3 text-sm leading-relaxed text-[#1F1D1A] focus:border-[#B45309] focus:outline-none"
                />
              </div>

              {body.trim() && (() => {
                const preview = renderTemplate(body, '홍길동', teacherSignature);
                const bytes = getSmsByteLength(preview);
                const isLms = bytes > 90;
                return (
                  <div className="rounded-lg border border-[#E5DEC9] bg-[#FFFDF9] p-3 text-xs text-[#57534E]">
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <p
                        className={`text-[11px] font-bold ${
                          isStudent ? 'text-[#1F513F]' : 'text-[#B45309]'
                        }`}
                      >
                        치환 미리보기 (홍길동)
                      </p>
                      <span
                        className={`font-mono text-[10px] font-bold tabular-nums ${
                          isLms ? 'text-[#B45309]' : 'text-[#78716C]'
                        }`}
                      >
                        {bytes}/{isLms ? '2000B LMS' : '90B SMS'}
                      </span>
                    </div>
                    <p className="whitespace-pre-wrap">{preview}</p>
                  </div>
                );
              })()}
            </div>

            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="flex-1 rounded-lg border border-[#DDD4BF] bg-[#F1EADD] py-3 text-sm font-bold text-[#57534E]"
              >
                취소
              </button>
              <button
                type="button"
                onClick={handleSave}
                className={`flex-1 rounded-lg py-3 text-sm font-bold text-[#FFFBF2] ${
                  isStudent ? 'bg-[#1F513F]' : 'bg-[#B45309]'
                }`}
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
