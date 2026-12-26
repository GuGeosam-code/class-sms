import type { SendAudience, Student } from '../types';
import { startNativeGoogleOAuth } from './sms';
import { buildClassNumberMap, cleanStudentDisplayName, getLocalDateKey, sortClassStudents } from './storage';

export const OAUTH_REDIRECT_URI = 'http://localhost:48291/callback';
export const DEEPLINK_EXAMPLE = 'classsms://send?nums=1,5&status=tardy&audience=parent';

const CLIENT_ID_KEY = 'class_sms_google_client_id_v1';
const USER_KEY = 'class_sms_google_user_v1';
const TOKEN_KEY = 'class_sms_google_token_v1';
const SHEET_ID_PREFIX = 'class_sms_sheet_id_v1_';

const APP_PROPERTY_KEY = 'app';
const APP_PROPERTY_VALUE = 'class-attendance-tracker';

// Built-in default OAuth 2.0 Web Client ID (shared with neis_attendance_teacher)
export const DEFAULT_GOOGLE_CLIENT_ID =
  '692253824158-gquj60t186sp2rl3m5ag15aek2oeuodq.apps.googleusercontent.com';

// Build-time optional override Client ID
export const ENV_GOOGLE_CLIENT_ID: string =
  ((import.meta as unknown as { env?: Record<string, string> }).env?.VITE_GOOGLE_CLIENT_ID || '').trim();

export interface GoogleUserProfile {
  email: string;
  name: string;
  picture?: string;
}

interface StoredToken {
  token: string;
  expiresAt: number;
  email?: string;
}

export type AttendanceCategoryKey = 'tardy' | 'absence' | 'early' | 'result' | 'other';

export interface SheetAttendanceEntry {
  studentNumber: number;
  name: string;
  statusLabel: string;
  statusCode: string;
  category: AttendanceCategoryKey;
  period?: string;
  note?: string;
}

export interface SheetStudentEntry {
  studentNumber: number;
  name: string;
  memo?: string;
}

export interface AttendanceSyncResult {
  dateKey: string;
  spreadsheetId: string;
  spreadsheetTitle: string;
  entries: SheetAttendanceEntry[];
  sheetStudents: SheetStudentEntry[];
}

export class GoogleAuthExpiredError extends Error {
  constructor(message = '구글 로그인 세션이 만료되었습니다. 다시 로그인해 주세요.') {
    super(message);
    this.name = 'GoogleAuthExpiredError';
  }
}

export function getGoogleClientId(): string {
  if (ENV_GOOGLE_CLIENT_ID) return ENV_GOOGLE_CLIENT_ID;
  try {
    const saved = (localStorage.getItem(CLIENT_ID_KEY) || '').trim();
    if (saved) return saved;
  } catch {
    // Ignore
  }
  return DEFAULT_GOOGLE_CLIENT_ID;
}

export function saveGoogleClientId(clientId: string): void {
  try {
    const trimmed = clientId.trim();
    if (trimmed) localStorage.setItem(CLIENT_ID_KEY, trimmed);
    else localStorage.removeItem(CLIENT_ID_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function getStoredGoogleUser(): GoogleUserProfile | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GoogleUserProfile;
    return parsed?.email ? parsed : null;
  } catch {
    return null;
  }
}

export function saveStoredGoogleUser(user: GoogleUserProfile | null): void {
  try {
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
    else localStorage.removeItem(USER_KEY);
  } catch {
    // Ignore
  }
}

export function getStoredAccessToken(): string | null {
  try {
    const raw = localStorage.getItem(TOKEN_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredToken;
    if (!parsed?.token || Date.now() >= parsed.expiresAt) {
      localStorage.removeItem(TOKEN_KEY);
      return null;
    }
    return parsed.token;
  } catch {
    return null;
  }
}

export function saveStoredAccessToken(token: string, expiresInSec = 3600, email?: string): void {
  try {
    const safeMs = Math.max(60, expiresInSec - 300) * 1000;
    const payload: StoredToken = {
      token,
      expiresAt: Date.now() + safeMs,
      email,
    };
    localStorage.setItem(TOKEN_KEY, JSON.stringify(payload));
  } catch {
    // Ignore
  }
}

export function clearGoogleAuthState(): void {
  try {
    const user = getStoredGoogleUser();
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    if (user?.email) {
      localStorage.removeItem(SHEET_ID_PREFIX + user.email);
    }
  } catch {
    // Ignore
  }
}

async function fetchGoogleUserInfo(accessToken: string): Promise<GoogleUserProfile> {
  const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new Error(`구글 계정 정보를 불러오지 못했습니다 (${res.status})`);
  }
  const data = (await res.json()) as { email?: string; name?: string; picture?: string };
  return {
    email: data.email || '',
    name: data.name || data.email || '선생님',
    picture: data.picture,
  };
}

export async function signInGoogleForAttendance(): Promise<{
  accessToken: string;
  user: GoogleUserProfile;
}> {
  const clientId = getGoogleClientId();
  if (!clientId) {
    throw new Error('MISSING_CLIENT_ID');
  }
  const { accessToken, expiresIn } = await startNativeGoogleOAuth(clientId, 'select_account');
  const user = await fetchGoogleUserInfo(accessToken);
  saveStoredAccessToken(accessToken, expiresIn, user.email);
  saveStoredGoogleUser(user);
  return { accessToken, user };
}

async function googleApiGet(url: string, accessToken: string): Promise<Response> {
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });
  if (res.status === 401) {
    try {
      localStorage.removeItem(TOKEN_KEY);
    } catch {
      // Ignore
    }
    throw new GoogleAuthExpiredError();
  }
  return res;
}

export async function findAttendanceSpreadsheet(
  accessToken: string,
  email?: string | null,
): Promise<{ spreadsheetId: string; title: string }> {
  const cacheKey = SHEET_ID_PREFIX + (email || 'default');
  try {
    const cachedId = localStorage.getItem(cacheKey);
    if (cachedId) {
      const checkRes = await googleApiGet(
        `https://sheets.googleapis.com/v4/spreadsheets/${cachedId}?fields=spreadsheetId,properties.title`,
        accessToken,
      );
      if (checkRes.ok) {
        const meta = (await checkRes.json()) as { properties?: { title?: string } };
        return {
          spreadsheetId: cachedId,
          title: meta.properties?.title || '학급출첵 출결부',
        };
      }
      if (checkRes.status === 404 || checkRes.status === 403) {
        localStorage.removeItem(cacheKey);
      }
    }
  } catch (err) {
    if (err instanceof GoogleAuthExpiredError) throw err;
  }

  // 1. Primary search: exact appProperties tag created by neis_attendance_teacher
  const q1 = encodeURIComponent(
    `mimeType='application/vnd.google-apps.spreadsheet' and trashed=false and appProperties has { key='${APP_PROPERTY_KEY}' and value='${APP_PROPERTY_VALUE}' }`,
  );
  const res1 = await googleApiGet(
    `https://www.googleapis.com/drive/v3/files?q=${q1}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime desc&pageSize=5`,
    accessToken,
  );
  if (res1.ok) {
    const data = (await res1.json()) as { files?: Array<{ id: string; name: string }> };
    if (data.files && data.files.length > 0) {
      const found = data.files[0];
      try {
        localStorage.setItem(cacheKey, found.id);
      } catch {
        // Ignore
      }
      return { spreadsheetId: found.id, title: found.name || '학급출첵 출결부' };
    }
  }

  // 2. Fallback search: spreadsheet name contains '학급출첵'
  const q2 = encodeURIComponent(
    `mimeType='application/vnd.google-apps.spreadsheet' and trashed=false and name contains '학급출첵'`,
  );
  const res2 = await googleApiGet(
    `https://www.googleapis.com/drive/v3/files?q=${q2}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime desc&pageSize=5`,
    accessToken,
  );
  if (res2.ok) {
    const data = (await res2.json()) as { files?: Array<{ id: string; name: string }> };
    if (data.files && data.files.length > 0) {
      const found = data.files[0];
      try {
        localStorage.setItem(cacheKey, found.id);
      } catch {
        // Ignore
      }
      return { spreadsheetId: found.id, title: found.name || '학급출첵 출결부' };
    }
  }

  throw new Error(
    '구글 드라이브에서 [학급출첵] 출결부 시트를 찾지 못했습니다. 먼저 출석 웹앱에서 구글 시트 동기화를 한 번 실행해 주세요.',
  );
}

export function classifyAttendanceCategory(
  statusCode: string,
  statusLabel: string,
): AttendanceCategoryKey {
  const code = statusCode.toLowerCase();
  if (code.includes('tardy') || statusLabel.includes('지각')) return 'tardy';
  if (code.includes('absence') || statusLabel.includes('결석')) return 'absence';
  if (code.includes('early') || statusLabel.includes('조퇴')) return 'early';
  if (code.includes('result') || statusLabel.includes('결과')) return 'result';
  return 'other';
}

export function getTemplateKeywordForCategory(category: AttendanceCategoryKey): string | undefined {
  if (category === 'tardy') return '지각';
  if (category === 'absence') return '결석';
  if (category === 'early') return '조퇴';
  if (category === 'result') return '결과';
  return undefined;
}

export async function fetchAttendanceFromGoogleSheet(
  dateKey: string = getLocalDateKey(),
): Promise<AttendanceSyncResult> {
  let accessToken = getStoredAccessToken();
  let user = getStoredGoogleUser();

  if (!accessToken) {
    const signed = await signInGoogleForAttendance();
    accessToken = signed.accessToken;
    user = signed.user;
  }

  const runFetch = async (token: string, email?: string | null): Promise<AttendanceSyncResult> => {
    const { spreadsheetId, title } = await findAttendanceSpreadsheet(token, email);

    const ranges = [
      encodeURIComponent("'출결기록'!A2:H"),
      encodeURIComponent("'학생명단'!A2:C"),
    ]
      .map((r) => `ranges=${r}`)
      .join('&');

    const res = await googleApiGet(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchGet?${ranges}`,
      token,
    );

    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`출결 시트 읽기 실패 (${res.status}): ${txt.slice(0, 120)}`);
    }

    const json = (await res.json()) as {
      valueRanges?: Array<{ values?: string[][] }>;
    };
    const recordRows = json.valueRanges?.[0]?.values || [];
    const studentRows = json.valueRanges?.[1]?.values || [];

    const sheetStudents: SheetStudentEntry[] = [];
    for (const row of studentRows) {
      const num = parseInt((row[0] || '').trim(), 10);
      const name = (row[1] || '').trim();
      const memo = (row[2] || '').trim() || undefined;
      if (Number.isFinite(num) && num > 0 && name) {
        sheetStudents.push({ studentNumber: num, name, memo });
      }
    }

    const entries: SheetAttendanceEntry[] = [];
    for (const row of recordRows) {
      // Columns: ['키', '날짜', '번호', '이름', '출결유형', '유형코드', '교시', '사유']
      const rowDate = (row[1] || '').trim();
      if (rowDate !== dateKey) continue;
      const studentNumber = parseInt((row[2] || '').trim(), 10);
      const name = (row[3] || '').trim();
      const statusLabel = (row[4] || '').trim();
      const statusCode = (row[5] || '').trim();
      if (!statusCode || statusCode === 'attendance') continue;
      // Exclude pre-approved excused attendance (인정 결석/지각/조퇴/결과), keeping 미인정/질병/기타
      if (
        statusCode.toLowerCase().startsWith('excused_') ||
        (statusLabel.includes('인정') && !statusLabel.includes('미인정'))
      ) {
        continue;
      }
      const period = (row[6] || '').trim() || undefined;
      const note = (row[7] || '').trim() || undefined;
      entries.push({
        studentNumber: Number.isFinite(studentNumber) ? studentNumber : 0,
        name,
        statusLabel: statusLabel || statusCode,
        statusCode,
        category: classifyAttendanceCategory(statusCode, statusLabel),
        period,
        note,
      });
    }

    entries.sort((a, b) => a.studentNumber - b.studentNumber);

    return {
      dateKey,
      spreadsheetId,
      spreadsheetTitle: title,
      entries,
      sheetStudents,
    };
  };

  try {
    return await runFetch(accessToken, user?.email);
  } catch (err) {
    if (err instanceof GoogleAuthExpiredError) {
      const signed = await signInGoogleForAttendance();
      return await runFetch(signed.accessToken, signed.user.email);
    }
    throw err;
  }
}

export interface ParsedDeepLinkSend {
  nums: number[];
  names: string[];
  audience?: SendAudience;
  statusCategory?: AttendanceCategoryKey;
  templateKeyword?: string;
  customBody?: string;
  sharedNote?: string;
  bannerLabel?: string;
}

/**
 * Parses deep links such as:
 *   classsms://send?nums=1,5&status=tardy&audience=parent
 *   classsms://send?names=홍길동,김영희&body=지각 확인 부탁드립니다&audience=parent
 */
export function parseClassSmsDeepLink(rawUrl: string): ParsedDeepLinkSend | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'classsms:') return null;
    const host = (parsed.hostname || '').toLowerCase();
    if (host && host !== 'send' && host !== 'attendance') return null;

    const params = parsed.searchParams;
    const numsRaw = params.get('nums') || params.get('numbers') || '';
    const nums = numsRaw
      .split(/[\s,./]+/)
      .map((t) => parseInt(t, 10))
      .filter((n) => Number.isFinite(n) && n >= 1);

    const namesRaw = params.get('names') || params.get('students') || '';
    const names = namesRaw
      .split(/[,|]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const audRaw = (params.get('audience') || '').toLowerCase();
    const audience: SendAudience | undefined =
      audRaw === 'student' || audRaw === 'parent' || audRaw === 'both'
        ? audRaw
        : undefined;

    const statusRaw = (params.get('status') || '').trim();
    const statusCategory = statusRaw
      ? classifyAttendanceCategory(statusRaw, statusRaw)
      : undefined;

    const templateKeyword =
      (params.get('template') || '').trim() ||
      (statusCategory ? getTemplateKeywordForCategory(statusCategory) : undefined);

    const customBody = (params.get('body') || params.get('message') || '').trim() || undefined;
    const sharedNote = (params.get('note') || params.get('reason') || '').trim() || undefined;

    if (nums.length === 0 && names.length === 0 && !customBody && !templateKeyword) {
      return null;
    }

    return {
      nums,
      names,
      audience,
      statusCategory,
      templateKeyword,
      customBody,
      sharedNote,
      bannerLabel: '출석 웹앱에서 전달됨',
    };
  } catch {
    return null;
  }
}

export function matchStudentsByNumsAndNames(
  classStudentsRaw: Student[],
  nums: number[],
  names: string[],
): Student[] {
  const sorted = sortClassStudents(classStudentsRaw);
  const numberMap = buildClassNumberMap(sorted);
  const numSet = new Set(nums);
  const nameSet = new Set(names.map((n) => cleanStudentDisplayName(n) || n.trim()));

  return sorted.filter((stu) => {
    const num = numberMap.get(stu.id);
    if (num != null && numSet.has(num)) return true;
    const clean = cleanStudentDisplayName(stu.name) || stu.name.trim();
    if (nameSet.has(clean) || nameSet.has(stu.name.trim())) return true;
    return false;
  });
}
