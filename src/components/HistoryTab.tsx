import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  History,
  Loader2,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { GatewaySettings, RecipientRole, SendLogEntry } from '../types';
import { cleanStudentDisplayName, createId, getLocalDateKey } from '../lib/storage';
import { sendSingleSms } from '../lib/sms';

interface HistoryTabProps {
  logs: SendLogEntry[];
  settings: GatewaySettings;
  initialSearch?: string;
  onClearInitialSearch?: () => void;
  onAddLog: (entry: SendLogEntry) => void;
  onClearLogs: () => void;
}

type FilterMode = 'today' | 'all' | 'failed';

export default function HistoryTab({
  logs,
  settings,
  initialSearch,
  onClearInitialSearch,
  onAddLog,
  onClearLogs,
}: HistoryTabProps) {
  const [filter, setFilter] = useState<FilterMode>(initialSearch ? 'all' : 'today');
  const [searchQuery, setSearchQuery] = useState(initialSearch || '');
  const [retryingId, setRetryingId] = useState<string | null>(null);

  useEffect(() => {
    if (initialSearch) {
      setSearchQuery(initialSearch);
      setFilter('all');
      onClearInitialSearch?.();
    }
  }, [initialSearch, onClearInitialSearch]);

  const todayKey = getLocalDateKey();

  const filteredLogs = useMemo(() => {
    let base = logs;
    if (filter === 'today') base = base.filter((l) => l.dateKey === todayKey);
    if (filter === 'failed') base = base.filter((l) => l.status === 'failed');

    const q = searchQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter((l) => {
      const cleanName = cleanStudentDisplayName(l.studentName).toLowerCase();
      return (
        l.studentName.toLowerCase().includes(q) ||
        cleanName.includes(q) ||
        l.templateTitle.toLowerCase().includes(q) ||
        l.message.toLowerCase().includes(q) ||
        l.phone.includes(q)
      );
    });
  }, [logs, filter, todayKey, searchQuery]);

  const searchStats = useMemo(() => {
    if (!searchQuery.trim()) return null;
    const total = filteredLogs.length;
    const stuCount = filteredLogs.filter((l) => l.parentRole === 'student').length;
    const parentCount = total - stuCount;
    return { total, stuCount, parentCount };
  }, [filteredLogs, searchQuery]);

  const handleRetry = async (entry: SendLogEntry) => {
    setRetryingId(entry.id);
    const res = await sendSingleSms(settings, entry.phone, entry.message);
    const now = new Date();
    onAddLog({
      ...entry,
      id: createId('log'),
      timestamp: now.toISOString(),
      dateKey: getLocalDateKey(now),
      status: res.ok ? 'success' : 'failed',
      error: res.error,
    });
    setRetryingId(null);
  };

  const handleClear = () => {
    if (!window.confirm('발송 기록을 모두 삭제할까요?')) return;
    onClearLogs();
  };

  const formatDateTime = (iso: string) => {
    const d = new Date(iso);
    const m = d.getMonth() + 1;
    const day = d.getDate();
    const h = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    return `${m}/${day} ${h}:${min}`;
  };

  const roleText = (role: RecipientRole) =>
    role === 'student' ? '학생' : role === 'mom' ? '엄마' : '아빠';

  return (
    <div className="space-y-3 pb-24">
      {/* Search bar for student timeline lookup */}
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#8C8478]" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => {
            setSearchQuery(e.target.value);
            if (e.target.value.trim() && filter === 'today') {
              setFilter('all');
            }
          }}
          placeholder="학생 이름·문구·내용 검색 (예: 홍길동)"
          className="w-full rounded-lg border border-[#DDD4BF] bg-[#FFFDF9] py-2 pr-9 pl-9 text-xs text-[#1F1D1A] focus:border-[#B45309] focus:outline-none"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-0.5 text-[#8C8478] hover:text-[#1F1D1A]"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Filter pills + Clear */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex gap-1.5">
          {(
            [
              { key: 'today', label: '오늘' },
              { key: 'all', label: '전체' },
              { key: 'failed', label: '실패만' },
            ] as const
          ).map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setFilter(item.key)}
              className={`rounded-md px-3 py-1.5 text-xs transition ${
                filter === item.key
                  ? 'bg-[#1F1D1A] font-bold text-[#F7F3EB]'
                  : 'border border-[#DDD4BF] bg-[#FFFDF9] font-medium text-[#78716C]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {logs.length > 0 && (
          <button
            type="button"
            onClick={handleClear}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-[#78716C] hover:bg-[#FBF0E6] hover:text-[#9A3412]"
          >
            <Trash2 className="h-3.5 w-3.5" /> 비우기
          </button>
        )}
      </div>

      {/* Summary bar when filtering by student/keyword */}
      {searchStats && (
        <div className="flex items-center justify-between rounded-lg border border-[#E5DEC9] bg-[#F1EADD] px-3 py-2 text-xs text-[#57534E]">
          <span>
            <strong className="text-[#1F1D1A]">‘{searchQuery.trim()}’</strong> 검색 결과 총{' '}
            <strong className="text-[#B45309]">{searchStats.total}건</strong> (학생{' '}
            {searchStats.stuCount} · 학부모 {searchStats.parentCount})
          </span>
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            className="font-bold text-[#78716C] hover:underline"
          >
            초기화
          </button>
        </div>
      )}

      {filteredLogs.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#D6CEBC] bg-[#FFFDF9] px-4 py-12 text-center">
          <History className="mb-2 h-8 w-8 text-[#B7AE9B]" />
          <p className="text-sm font-bold text-[#57534E]">
            {searchQuery.trim() ? '검색된 발송 기록이 없습니다' : '발송 기록이 없습니다'}
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {filteredLogs.map((log) => {
            const isStu = log.parentRole === 'student';
            const displayName = cleanStudentDisplayName(log.studentName) || log.studentName;
            return (
              <div
                key={log.id}
                className="rounded-xl border border-[#E5DEC9] bg-[#FFFDF9] p-3.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          setSearchQuery(displayName);
                          setFilter('all');
                        }}
                        className="font-bold text-[#1F1D1A] underline-offset-2 hover:underline"
                        title="이 학생 기록만 모아보기"
                      >
                        {displayName}
                      </button>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                          isStu
                            ? 'bg-[#E3EFEA] text-[#1F513F]'
                            : 'bg-[#F4E6CE] text-[#9A3412]'
                        }`}
                      >
                        {roleText(log.parentRole)}
                      </span>
                      {log.className && (
                        <span className="rounded bg-[#F1EADD] px-1.5 py-0.5 text-[10px] text-[#78716C]">
                          {log.className}
                        </span>
                      )}
                      <span className="text-[11px] font-semibold text-[#57534E]">
                        {log.templateTitle}
                      </span>
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-[#8C8478]">
                      {log.phone} · {formatDateTime(log.timestamp)}
                    </div>
                  </div>

                  {log.status === 'success' ? (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded border border-[#1F513F] px-1.5 py-0.5 text-[11px] font-bold text-[#1F513F]">
                      <CheckCircle2 className="h-3 w-3" /> 완료
                    </span>
                  ) : (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded border border-[#9A3412] bg-[#FBF0E6] px-1.5 py-0.5 text-[11px] font-bold text-[#9A3412]">
                      <AlertCircle className="h-3 w-3" /> 실패
                    </span>
                  )}
                </div>

                <p className="mt-2 whitespace-pre-wrap rounded-lg border border-[#EAE4D5] bg-[#F7F3EB] px-3 py-2 text-xs leading-relaxed text-[#57534E]">
                  {log.message}
                </p>

                {log.status === 'failed' && (
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <p className="text-[11px] text-[#9A3412]">{log.error || '전송 실패'}</p>
                    <button
                      type="button"
                      disabled={retryingId === log.id}
                      onClick={() => handleRetry(log)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#D4A78B] bg-[#FBF0E6] px-2.5 py-1.5 text-xs font-bold text-[#9A3412] hover:bg-[#F5E0CE] disabled:opacity-50"
                    >
                      {retryingId === log.id ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3 w-3" />
                      )}
                      재전송
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
