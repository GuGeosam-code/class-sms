import { useEffect, useRef, useState } from 'react';
import {
  CalendarCheck,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  Download,
  FileText,
  Link2,
  Loader2,
  LogOut,
  Send,
  Settings2,
  Smartphone,
  Upload,
  Users,
} from 'lucide-react';
import type { AppDataBackup, GatewaySettings } from '../types';
import {
  checkNativeSmsPermission,
  copyTextNative,
  exportBackupNative,
  openNativeAppSettings,
  requestNativePhoneStatePermission,
  requestNativeSmsPermission,
  sendSingleSms,
} from '../lib/sms';
import { formatPhoneDisplay } from '../lib/phone';
import {
  clearGoogleAuthState,
  DEEPLINK_EXAMPLE,
  ENV_GOOGLE_CLIENT_ID,
  fetchAttendanceFromGoogleSheet,
  getGoogleClientId,
  getStoredGoogleUser,
  OAUTH_REDIRECT_URI,
  saveGoogleClientId,
  signInGoogleForAttendance,
  type GoogleUserProfile,
  type SheetStudentEntry,
} from '../lib/attendanceSync';

interface SettingsTabProps {
  settings: GatewaySettings;
  classCount: number;
  studentCount: number;
  templateCount: number;
  onManageStudents: () => void;
  onManageTemplates: () => void;
  onImportSheetStudents: (entries: SheetStudentEntry[]) => { added: number; updated: number };
  onChangeSettings: (settings: GatewaySettings) => void;
  onExportBackup: () => string;
  onImportBackup: (raw: string) => void;
}

export default function SettingsTab({
  settings,
  classCount,
  studentCount,
  templateCount,
  onManageStudents,
  onManageTemplates,
  onImportSheetStudents,
  onChangeSettings,
  onExportBackup,
  onImportBackup,
}: SettingsTabProps) {
  const [testPhone, setTestPhone] = useState('');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [smsPermGranted, setSmsPermGranted] = useState<boolean | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Google Sheets [학급출첵] sync state
  const [googleUser, setGoogleUser] = useState<GoogleUserProfile | null>(() =>
    getStoredGoogleUser(),
  );
  const [googleClientId, setGoogleClientId] = useState<string>(() => getGoogleClientId());
  const [googleSetupOpen, setGoogleSetupOpen] = useState<boolean>(
    () => !getGoogleClientId() && !ENV_GOOGLE_CLIENT_ID,
  );
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleMsg, setGoogleMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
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
  }, []);

  const handleRequestSmsPerm = async () => {
    const ok = await requestNativeSmsPermission();
    setSmsPermGranted(ok);
  };

  const handleTestSend = async () => {
    if (!testPhone.trim()) {
      setTestResult({ ok: false, text: '테스트를 받을 본인 휴대폰 번호를 입력해 주세요.' });
      return;
    }
    setTesting(true);
    setTestResult(null);
    const res = await sendSingleSms(
      settings,
      testPhone,
      '[학급 문자] 안드로이드 SMS 발송 테스트가 정상적으로 완료되었습니다!',
    );
    setTesting(false);
    setTestResult(
      res.ok
        ? { ok: true, text: '테스트 문자 발송 요청 성공! 몇 초 내에 문자가 도착합니다.' }
        : { ok: false, text: res.error || '테스트 발송에 실패했습니다.' },
    );
  };

  const handleDownloadBackup = async () => {
    const json = onExportBackup();
    const filename = `학급문자_백업_${new Date().toISOString().slice(0, 10)}.json`;
    const res = await exportBackupNative(filename, json);
    if (res.ok) {
      window.alert(`백업 파일 저장 완료!\n위치: ${res.location || filename}`);
    } else {
      window.alert(res.error || '백업 파일 저장에 실패했습니다.');
    }
  };

  const handleUploadBackup = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const text = String(reader.result || '');
        onImportBackup(text);
        window.alert('백업 데이터를 성공적으로 복원했습니다!');
      } catch (err) {
        window.alert(err instanceof Error ? err.message : '백업 파일을 읽지 못했습니다.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleGoogleSignIn = async () => {
    const trimmed = googleClientId.trim();
    if (trimmed && !ENV_GOOGLE_CLIENT_ID) {
      saveGoogleClientId(trimmed);
    }
    if (!getGoogleClientId()) {
      setGoogleSetupOpen(true);
      setGoogleMsg({
        ok: false,
        text: '먼저 아래에 Google Client ID를 입력해 주세요.',
      });
      return;
    }
    setGoogleBusy(true);
    setGoogleMsg(null);
    try {
      const { user } = await signInGoogleForAttendance();
      setGoogleUser(user);
      setGoogleMsg({
        ok: true,
        text: `${user.name} (${user.email}) 계정이 연결되었습니다. 발송 탭에서 '출결 불러오기'를 바로 사용할 수 있습니다.`,
      });
    } catch (err) {
      setGoogleMsg({
        ok: false,
        text: err instanceof Error ? err.message : '구글 로그인에 실패했습니다.',
      });
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleGoogleSignOut = () => {
    clearGoogleAuthState();
    setGoogleUser(null);
    setGoogleMsg({ ok: true, text: '구글 계정 연동을 해제했습니다.' });
  };

  const handleImportRosterFromSheet = async () => {
    setGoogleBusy(true);
    setGoogleMsg(null);
    try {
      const res = await fetchAttendanceFromGoogleSheet();
      if (res.sheetStudents.length === 0) {
        setGoogleMsg({
          ok: false,
          text: '출결부 시트의 학생명단 탭이 비어 있습니다.',
        });
      } else {
        const { added, updated } = onImportSheetStudents(res.sheetStudents);
        setGoogleMsg({
          ok: true,
          text: `[${res.spreadsheetTitle}] 명단 동기화 완료! 신규 ${added}명 추가, 기존 ${updated}명 번호 맞춤`,
        });
      }
    } catch (err) {
      setGoogleMsg({
        ok: false,
        text: err instanceof Error ? err.message : '시트 명단을 불러오지 못했습니다.',
      });
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleCopyHelper = async (text: string, label: string) => {
    const ok = await copyTextNative(text);
    setGoogleMsg({
      ok,
      text: ok ? `${label} 복사 완료!` : '복사에 실패했습니다.',
    });
  };

  const _typeCheck: AppDataBackup['version'] = 1;
  void _typeCheck;

  return (
    <div className="space-y-4 pb-24">
      {/* Grouped Roster & Template Management Card */}
      <div className="divide-y divide-[#E5DEC9] overflow-hidden rounded-xl border border-[#DDD4BF] bg-[#FFFDF9]">
        <button
          type="button"
          onClick={onManageStudents}
          className="flex w-full items-center justify-between gap-3 p-4 text-left transition hover:bg-[#FAF6ED] active:scale-[0.99]"
        >
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#F1EADD] text-[#B45309]">
              <Users className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold text-[#1F1D1A]">반 · 학생 명단 관리</div>
              <div className="mt-0.5 text-xs text-[#78716C]">
                현재 {classCount}개 반 · 총 {studentCount}명 등록 (연락처 불러오기·편집)
              </div>
            </div>
          </div>
          <ChevronRight className="h-5 w-5 shrink-0 text-[#8C8478]" />
        </button>

        <button
          type="button"
          onClick={onManageTemplates}
          className="flex w-full items-center justify-between gap-3 p-4 text-left transition hover:bg-[#FAF6ED] active:scale-[0.99]"
        >
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#E8F3EE] text-[#1F513F]">
              <FileText className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold text-[#1F1D1A]">문구 템플릿 관리</div>
              <div className="mt-0.5 text-xs text-[#78716C]">
                저장된 문구 {templateCount}개 (학생용·학부모용 추가·수정)
              </div>
            </div>
          </div>
          <ChevronRight className="h-5 w-5 shrink-0 text-[#8C8478]" />
        </button>
      </div>

      {/* Show permission warning + 3-step guide only when SMS permission is NOT granted */}
      {smsPermGranted === false && (
        <>
          <div className="flex items-start gap-3 rounded-xl border border-[#E0C8A4] bg-[#FBF4E6] p-4 text-[#7C3A0A]">
            <Smartphone className="mt-0.5 h-5 w-5 shrink-0 text-[#B45309]" />
            <div className="min-w-0 flex-1 text-xs leading-relaxed">
              <p className="font-bold">문자(SMS) 발송 권한이 필요합니다</p>
              <p className="mt-0.5 opacity-90">
                최초 1회 문자 권한을 허용하면 이 휴대폰에서 바로 문자를 보낼 수 있습니다.
              </p>
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleRequestSmsPerm}
                  className="rounded-md bg-[#B45309] px-2.5 py-1.5 text-xs font-bold text-[#FFFBF2]"
                >
                  권한 요청
                </button>
                <button
                  type="button"
                  onClick={openNativeAppSettings}
                  className="inline-flex items-center gap-1 rounded-md border border-[#B45309]/40 bg-[#FFFDF9] px-2.5 py-1.5 text-xs font-bold text-[#9A3412]"
                >
                  <Settings2 className="h-3.5 w-3.5" />
                  앱 정보(권한 설정) 바로 열기
                </button>
              </div>
            </div>
          </div>

          <section className="rounded-xl border border-[#E5DEC9] bg-[#FFFDF9] p-4">
            <h2 className="mb-2.5 text-sm font-bold text-[#1F1D1A]">
              문자(SMS) 권한이 안 켜질 때 (안드로이드 13+ 3단계 해제)
            </h2>
            <ol className="space-y-2 text-xs leading-relaxed text-[#57534E]">
              <li className="flex gap-2.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-[#F1EADD] font-mono text-[11px] font-bold text-[#1F1D1A]">
                  1
                </span>
                <span>
                  위 <strong className="text-[#1F1D1A]">‘앱 정보(권한 설정) 바로 열기’</strong>{' '}
                  버튼을 누릅니다.
                </span>
              </li>
              <li className="flex gap-2.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-[#F1EADD] font-mono text-[11px] font-bold text-[#1F1D1A]">
                  2
                </span>
                <span>
                  화면 우측 상단 <strong className="text-[#1F1D1A]">점 3개(⋮)</strong> ➔{' '}
                  <strong className="text-[#B45309]">제한된 설정 허용</strong>을 누르고 잠금을
                  해제합니다.
                </span>
              </li>
              <li className="flex gap-2.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-[#F1EADD] font-mono text-[11px] font-bold text-[#1F1D1A]">
                  3
                </span>
                <span>
                  바로 아래 <strong className="text-[#1F1D1A]">권한 ➔ SMS ➔ 허용</strong>을
                  선택하면 완료됩니다!
                </span>
              </li>
            </ol>
          </section>
        </>
      )}

      {/* Google Sheets [학급출첵] & Deep Link Sync Section */}
      <section className="space-y-3 rounded-xl border border-[#DDD4BF] bg-[#FFFDF9] p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarCheck className="h-4 w-4 text-[#1F513F]" />
            <h2 className="text-sm font-bold text-[#1F1D1A]">
              학급출첵 연동 (Google · 딥링크)
            </h2>
          </div>
          {googleUser && (
            <span className="rounded bg-[#E8F3EE] px-2 py-0.5 text-[10px] font-bold text-[#1F513F]">
              연결됨
            </span>
          )}
        </div>

        {googleUser ? (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 rounded-lg border border-[#BDD5C9] bg-[#E8F3EE]/60 px-3 py-2 text-xs">
              <div className="min-w-0">
                <div className="truncate font-bold text-[#1F1D1A]">{googleUser.name}</div>
                <div className="truncate text-[11px] text-[#57534E]">{googleUser.email}</div>
              </div>
              <button
                type="button"
                onClick={handleGoogleSignOut}
                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#DDD4BF] bg-[#FFFDF9] px-2.5 py-1.5 text-[11px] font-bold text-[#57534E]"
              >
                <LogOut className="h-3 w-3" /> 해제
              </button>
            </div>

            <button
              type="button"
              disabled={googleBusy}
              onClick={handleImportRosterFromSheet}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#1F513F]/30 bg-[#E8F3EE] py-2.5 text-xs font-bold text-[#1F513F] hover:bg-[#DCECE4] disabled:opacity-50"
            >
              {googleBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Users className="h-3.5 w-3.5" />
              )}
              [학급출첵] 시트에서 학생 명단·번호 가져오기
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            <p className="text-xs leading-relaxed text-[#78716C]">
              구글 계정으로 로그인하면 PC·폰 출석 웹앱(<strong className="text-[#1F1D1A]">학급출첵</strong>)의
              오늘 지각·결석·조퇴 학생을 발송 화면으로 자동 불러옵니다.
            </p>
            <button
              type="button"
              disabled={googleBusy}
              onClick={handleGoogleSignIn}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#1F513F] py-2.5 text-xs font-bold text-[#FFFBF2] hover:bg-[#173F31] disabled:opacity-50"
            >
              {googleBusy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <CalendarCheck className="h-4 w-4" />
              )}
              Google 계정으로 연결하기
            </button>
          </div>
        )}

        {googleMsg && (
          <p
            className={`rounded-lg border px-3 py-2 text-xs font-medium ${
              googleMsg.ok
                ? 'border-[#BDD5C9] bg-[#E8F3EE] text-[#1F513F]'
                : 'border-[#E0B8A4] bg-[#FBF0E6] text-[#9A3412]'
            }`}
          >
            {googleMsg.text}
          </p>
        )}

        {/* Collapsible Client ID & Deep Link Guide */}
        <button
          type="button"
          onClick={() => setGoogleSetupOpen((v) => !v)}
          className="flex w-full items-center justify-between pt-1 text-xs font-bold text-[#57534E]"
        >
          <span className="inline-flex items-center gap-1">
            <Link2 className="h-3.5 w-3.5" />
            Google Client ID · 딥링크 연동 설정
          </span>
          {googleSetupOpen ? (
            <ChevronUp className="h-4 w-4" />
          ) : (
            <ChevronDown className="h-4 w-4" />
          )}
        </button>

        {googleSetupOpen && (
          <div className="space-y-2.5 rounded-lg border border-[#E5DEC9] bg-[#F7F3EB] p-3 text-xs">
            <div>
              <label className="mb-1 block text-[11px] font-bold text-[#57534E]">
                Google OAuth Client ID (학급출첵과 동일한 웹 클라이언트 ID)
              </label>
              <input
                type="text"
                value={googleClientId}
                disabled={Boolean(ENV_GOOGLE_CLIENT_ID)}
                onChange={(e) => {
                  setGoogleClientId(e.target.value);
                  saveGoogleClientId(e.target.value);
                }}
                placeholder="1234567890-xxxx.apps.googleusercontent.com"
                className="w-full rounded-md border border-[#DDD4BF] bg-[#FFFDF9] px-2.5 py-2 font-mono text-[11px] text-[#1F1D1A] focus:border-[#1F513F] focus:outline-none disabled:opacity-60"
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between text-[11px]">
                <span className="font-bold text-[#57534E]">
                  Google Cloud 승인된 리디렉션 URI (1회 등록)
                </span>
                <button
                  type="button"
                  onClick={() => handleCopyHelper(OAUTH_REDIRECT_URI, '리디렉션 URI')}
                  className="inline-flex items-center gap-1 font-bold text-[#1F513F] hover:underline"
                >
                  <Copy className="h-3 w-3" /> 복사
                </button>
              </div>
              <div className="truncate rounded border border-[#DDD4BF] bg-[#FFFDF9] px-2.5 py-1.5 font-mono text-[11px] text-[#1F1D1A]">
                {OAUTH_REDIRECT_URI}
              </div>
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between text-[11px]">
                <span className="font-bold text-[#57534E]">
                  웹앱 바로 열기 딥링크 형식 (방법 A)
                </span>
                <button
                  type="button"
                  onClick={() => handleCopyHelper(DEEPLINK_EXAMPLE, '딥링크 예시')}
                  className="inline-flex items-center gap-1 font-bold text-[#B45309] hover:underline"
                >
                  <Copy className="h-3 w-3" /> 복사
                </button>
              </div>
              <div className="truncate rounded border border-[#DDD4BF] bg-[#FFFDF9] px-2.5 py-1.5 font-mono text-[10px] text-[#57534E]">
                {DEEPLINK_EXAMPLE}
              </div>
              <p className="mt-1 text-[10px] leading-relaxed text-[#78716C]">
                파라미터: <code>nums</code>(번호), <code>names</code>(이름),{' '}
                <code>status</code>(tardy/absence/early), <code>audience</code>(parent/student/both),{' '}
                <code>note</code>(사유), <code>body</code>(직접 문구)
              </p>
            </div>
          </div>
        )}
      </section>

      {/* Send Options Form */}
      <section className="space-y-3 rounded-xl border border-[#E5DEC9] bg-[#FFFDF9] p-4">
        <h2 className="text-sm font-bold text-[#1F1D1A]">발송 환경 설정</h2>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block text-xs font-bold text-[#57534E]">
              순차 발송 간격 (초)
            </label>
            <select
              value={settings.delayMs}
              onChange={(e) =>
                onChangeSettings({ ...settings, delayMs: Number(e.target.value) })
              }
              className="w-full rounded-lg border border-[#DDD4BF] bg-[#F7F3EB] px-3 py-2.5 text-sm text-[#1F1D1A] focus:border-[#B45309] focus:outline-none"
            >
              <option value={1000}>1초</option>
              <option value={1500}>1.5초 (권장)</option>
              <option value={2000}>2초</option>
              <option value={3000}>3초</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold text-[#57534E]">
              유심(SIM) 선택
            </label>
            <select
              value={settings.simNumber}
              onChange={(e) => {
                const nextSim = Number(e.target.value) as 0 | 1 | 2;
                onChangeSettings({
                  ...settings,
                  simNumber: nextSim,
                });
                if (nextSim === 1 || nextSim === 2) {
                  requestNativePhoneStatePermission();
                }
              }}
              className="w-full rounded-lg border border-[#DDD4BF] bg-[#F7F3EB] px-3 py-2.5 text-sm text-[#1F1D1A] focus:border-[#B45309] focus:outline-none"
            >
              <option value={0}>폰 기본 설정</option>
              <option value={1}>SIM 1</option>
              <option value={2}>SIM 2</option>
            </select>
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-bold text-[#57534E]">
            문자 하단 서명 (선택)
          </label>
          <input
            type="text"
            value={settings.teacherSignature}
            onChange={(e) =>
              onChangeSettings({ ...settings, teacherSignature: e.target.value })
            }
            placeholder="예: - 3학년 2반 담임 드림"
            className="w-full rounded-lg border border-[#DDD4BF] bg-[#F7F3EB] px-3 py-2.5 text-sm text-[#1F1D1A] focus:border-[#B45309] focus:bg-[#FFFDF9] focus:outline-none"
          />
        </div>
      </section>

      {/* Test SMS */}
      <section className="space-y-3 rounded-xl border border-[#E5DEC9] bg-[#FFFDF9] p-4">
        <h2 className="text-sm font-bold text-[#1F1D1A]">내 번호로 테스트 문자 보내기</h2>
        <div className="flex items-center gap-2">
          <input
            type="tel"
            value={testPhone}
            onChange={(e) => setTestPhone(formatPhoneDisplay(e.target.value))}
            placeholder="010-1234-5678"
            className="min-w-0 flex-1 rounded-lg border border-[#DDD4BF] bg-[#F7F3EB] px-3 py-2.5 font-mono text-sm text-[#1F1D1A] focus:border-[#B45309] focus:bg-[#FFFDF9] focus:outline-none"
          />
          <button
            type="button"
            disabled={testing}
            onClick={handleTestSend}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#B45309] px-3.5 py-2.5 text-xs font-bold text-[#FFFBF2] hover:bg-[#9A3412] disabled:bg-[#CFC7B6]"
          >
            {testing ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
            테스트 발송
          </button>
        </div>
        {testResult && (
          <p
            className={`rounded-lg border px-3 py-2 text-xs font-medium ${
              testResult.ok
                ? 'border-[#BDD5C9] bg-[#E8F3EE] text-[#1F513F]'
                : 'border-[#E0B8A4] bg-[#FBF0E6] text-[#9A3412]'
            }`}
          >
            {testResult.text}
          </p>
        )}
      </section>

      {/* Backup & Restore */}
      <section className="space-y-2.5 rounded-xl border border-[#E5DEC9] bg-[#FFFDF9] p-4">
        <h2 className="text-sm font-bold text-[#1F1D1A]">데이터 백업 및 복원</h2>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={handleDownloadBackup}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DDD4BF] bg-[#F1EADD] py-2.5 text-xs font-bold text-[#57534E] hover:bg-[#E8DEC9]"
          >
            <Download className="h-4 w-4" /> 백업 저장 (JSON)
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#DDD4BF] bg-[#F1EADD] py-2.5 text-xs font-bold text-[#57534E] hover:bg-[#E8DEC9]"
          >
            <Upload className="h-4 w-4" /> 백업 복원
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleUploadBackup}
            className="hidden"
          />
        </div>
      </section>

      {/* Quiet app info shortcut when SMS permission is already granted */}
      {smsPermGranted && (
        <button
          type="button"
          onClick={openNativeAppSettings}
          className="flex w-full items-center justify-between rounded-xl border border-[#E5DEC9] bg-[#FFFDF9] px-4 py-3 text-xs font-medium text-[#78716C] hover:text-[#1F1D1A]"
        >
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#1F513F]">
            <CheckCircle2 className="h-4 w-4" /> 문자(SMS) 권한 허용됨
          </span>
          <span className="inline-flex items-center gap-1 font-semibold text-[#57534E]">
            앱 권한 설정 <ChevronRight className="h-3.5 w-3.5" />
          </span>
        </button>
      )}

      <p className="pt-1 text-center font-mono text-[11px] text-[#A8A29E]">학급 문자 v1.1</p>
    </div>
  );
}
