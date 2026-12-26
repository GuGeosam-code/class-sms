import type { RecipientRole, Student } from '../types';
import { formatPhoneDisplay, isValidPhone } from './phone';
import { cleanStudentDisplayName, createId } from './storage';

function sameStudentName(a: string, b: string): boolean {
  const ca = cleanStudentDisplayName(a) || a.trim();
  const cb = cleanStudentDisplayName(b) || b.trim();
  return Boolean(ca) && ca === cb;
}

const TRAILING_NOTE_REGEX = /\s*(\([^)]*\)|\[[^\]]*\])\s*$/;
const MOM_REGEX = /[\s\-_/(]*(어머님|어머니|엄마|모|mom|mother)[\s\-_/)]*$/i;
const DAD_REGEX = /[\s\-_/(]*(아버님|아버지|아빠|부|dad|father)[\s\-_/)]*$/i;
const GENERIC_PARENT_REGEX = /[\s\-_/(]*(학부모|보호자|부모님|부모)[\s\-_/)]*$/i;
const STUDENT_REGEX = /[\s\-_/(]*(학생|본인|student)[\s\-_/)]*$/i;

export function parseKoreanParentName(rawName: string): {
  studentName: string;
  role: RecipientRole;
} {
  let trimmed = rawName.trim();
  if (!trimmed) {
    return { studentName: '이름없음', role: 'student' };
  }

  // Strip trailing notes like "(동아리)" or "[1반]" so "홍길동학생(동아리)" merges with "홍길동"
  let withoutNote = trimmed;
  while (TRAILING_NOTE_REGEX.test(withoutNote)) {
    withoutNote = withoutNote.replace(TRAILING_NOTE_REGEX, '').trim();
  }
  trimmed = withoutNote || trimmed;

  if (DAD_REGEX.test(trimmed)) {
    const cleaned = trimmed.replace(DAD_REGEX, '').trim();
    return { studentName: cleaned || trimmed, role: 'dad' };
  }
  if (MOM_REGEX.test(trimmed)) {
    const cleaned = trimmed.replace(MOM_REGEX, '').trim();
    return { studentName: cleaned || trimmed, role: 'mom' };
  }
  if (GENERIC_PARENT_REGEX.test(trimmed)) {
    const cleaned = trimmed.replace(GENERIC_PARENT_REGEX, '').trim();
    return { studentName: cleaned || trimmed, role: 'mom' };
  }
  if (STUDENT_REGEX.test(trimmed)) {
    const cleaned = trimmed.replace(STUDENT_REGEX, '').trim();
    return { studentName: cleaned || trimmed, role: 'student' };
  }

  return { studentName: trimmed, role: 'student' };
}

/**
 * Parses Excel/CSV pasted text.
 * Supports:
 * - "홍길동" (1 column: name-only for phone-less students or NEIS roster paste)
 * - "1, 홍길동" or "1\t홍길동" (2 columns: attendance number + name)
 * - "홍길동, 010-0000-1111, 010-1111-2222, 010-3333-4444" (name, student, mom, dad)
 * - "홍길동, 010-1111-2222, 010-3333-4444" (name, mom, dad)
 * - "홍길동 모, 010-1111-2222" / "홍길동, 010-0000-1111" (auto-detects role)
 */
export function importFromCsvText(
  existingStudents: Student[],
  classId: string,
  csvText: string,
): { nextStudents: Student[]; addedCount: number; updatedCount: number } {
  const lines = csvText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const next = existingStudents.map((s) => ({ ...s }));
  let addedCount = 0;
  let updatedCount = 0;

  for (const line of lines) {
    const parts = line.includes('\t')
      ? line.split('\t').map((p) => p.trim())
      : line.split(',').map((p) => p.trim());

    if (parts.length === 0 || !parts[0]) continue;

    // Skip common header rows
    if (
      /^(번호|학번|학생|이름|성명|name|no\.?)$/i.test(parts[0]) &&
      (!parts[1] || !isValidPhone(parts[1]))
    ) {
      continue;
    }

    // 1 column: name-only (e.g. NEIS roster name column paste)
    if (parts.length === 1) {
      const { studentName } = parseKoreanParentName(parts[0]);
      if (!studentName || /^\d+$/.test(studentName)) continue;
      const found = next.find((s) => s.classId === classId && sameStudentName(s.name, studentName));
      if (!found) {
        next.push({
          id: createId('stu'),
          classId,
          name: studentName,
          studentPhone: '',
          momPhone: '',
          dadPhone: '',
        });
        addedCount++;
      }
      continue;
    }

    // 2 columns where col0 is attendance number (1~99) and col1 is name (not a phone)
    if (
      parts.length === 2 &&
      /^\d{1,2}$/.test(parts[0]) &&
      parts[1] &&
      !isValidPhone(parts[1])
    ) {
      const stuNum = parseInt(parts[0], 10);
      const { studentName } = parseKoreanParentName(parts[1]);
      if (!studentName) continue;
      const found = next.find((s) => s.classId === classId && sameStudentName(s.name, studentName));
      if (found) {
        found.name = studentName;
        found.studentNumber = stuNum;
        updatedCount++;
      } else {
        next.push({
          id: createId('stu'),
          classId,
          studentNumber: stuNum,
          name: studentName,
          studentPhone: '',
          momPhone: '',
          dadPhone: '',
        });
        addedCount++;
      }
      continue;
    }

    const rawName = parts[0];
    const col1 = parts[1] || '';
    const col2 = parts[2] || '';
    const col3 = parts[3] || '';

    // 4 columns: name, student, mom, dad
    if (parts.length >= 4 && (isValidPhone(col1) || isValidPhone(col2) || isValidPhone(col3))) {
      const { studentName } = parseKoreanParentName(rawName);
      const stuTel = isValidPhone(col1) ? formatPhoneDisplay(col1) : '';
      const momTel = isValidPhone(col2) ? formatPhoneDisplay(col2) : '';
      const dadTel = isValidPhone(col3) ? formatPhoneDisplay(col3) : '';
      const found = next.find((s) => s.classId === classId && sameStudentName(s.name, studentName));
      if (found) {
        found.name = studentName;
        if (stuTel) found.studentPhone = stuTel;
        if (momTel) found.momPhone = momTel;
        if (dadTel) found.dadPhone = dadTel;
        updatedCount++;
      } else {
        next.push({
          id: createId('stu'),
          classId,
          name: studentName,
          studentPhone: stuTel,
          momPhone: momTel,
          dadPhone: dadTel,
        });
        addedCount++;
      }
      continue;
    }

    // 3 columns with two valid phone numbers: name, mom, dad
    if (isValidPhone(col1) && isValidPhone(col2)) {
      const { studentName } = parseKoreanParentName(rawName);
      const found = next.find((s) => s.classId === classId && sameStudentName(s.name, studentName));
      if (found) {
        found.name = studentName;
        found.momPhone = formatPhoneDisplay(col1);
        found.dadPhone = formatPhoneDisplay(col2);
        updatedCount++;
      } else {
        next.push({
          id: createId('stu'),
          classId,
          name: studentName,
          studentPhone: '',
          momPhone: formatPhoneDisplay(col1),
          dadPhone: formatPhoneDisplay(col2),
        });
        addedCount++;
      }
      continue;
    }

    // Single phone column (auto-detect student / mom / dad)
    const validPhone = isValidPhone(col1) ? col1 : isValidPhone(col2) ? col2 : '';
    if (!validPhone) continue;

    const merged = mergeRawEntries(next, classId, [{ rawName, phone: validPhone }]);
    next.length = 0;
    next.push(...merged.nextStudents);
    addedCount += merged.addedCount;
    updatedCount += merged.updatedCount;
  }

  return { nextStudents: next, addedCount, updatedCount };
}

export interface VcfContact {
  id: string;
  rawName: string;
  phone: string;
}

function decodeQuotedPrintableUtf8(input: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i++) {
    if (
      input[i] === '=' &&
      i + 2 < input.length &&
      /^[0-9A-Fa-f]{2}$/.test(input.slice(i + 1, i + 3))
    ) {
      bytes.push(parseInt(input.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(input.charCodeAt(i) & 0xff);
    }
  }
  try {
    return new TextDecoder('utf-8').decode(new Uint8Array(bytes));
  } catch {
    return input;
  }
}

function decodeVcardValue(rawValue: string, paramsUpper: string): string {
  let value = rawValue;
  if (paramsUpper.includes('QUOTED-PRINTABLE')) {
    value = decodeQuotedPrintableUtf8(value);
  }
  return value
    .replace(/\\n/gi, ' ')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .trim();
}

/**
 * Parses Android / Samsung / Google Contacts .vcf (vCard 2.1/3.0/4.0) text locally in browser.
 * Properly decodes UTF-8 QUOTED-PRINTABLE Korean names and folded lines.
 */
export function parseVcfContacts(vcfText: string): VcfContact[] {
  const unfolded = vcfText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/=\n(?=[0-9A-Fa-f=])/g, '')
    .replace(/=\n/g, '')
    .replace(/\n[ \t]/g, '');

  const blocks = unfolded.split(/BEGIN:VCARD/i).slice(1);
  const results: VcfContact[] = [];
  let idx = 0;

  for (const block of blocks) {
    const endIdx = block.search(/END:VCARD/i);
    const body = endIdx >= 0 ? block.slice(0, endIdx) : block;
    const lines = body.split('\n');

    let fnName = '';
    let nName = '';
    const phones: string[] = [];

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      const colonIdx = line.indexOf(':');
      if (colonIdx < 0) continue;

      const left = line.slice(0, colonIdx);
      const value = line.slice(colonIdx + 1);
      const semiIdx = left.indexOf(';');
      const propName = (semiIdx >= 0 ? left.slice(0, semiIdx) : left)
        .replace(/^item\d+\./i, '')
        .toUpperCase();
      const paramsUpper = (semiIdx >= 0 ? left.slice(semiIdx + 1) : '').toUpperCase();

      if (propName === 'FN') {
        const decoded = decodeVcardValue(value, paramsUpper);
        if (decoded) fnName = decoded;
      } else if (propName === 'N' && !nName) {
        const decoded = decodeVcardValue(value, paramsUpper);
        const parts = decoded
          .split(';')
          .map((p) => p.trim())
          .filter(Boolean);
        if (parts.length > 0) {
          nName = parts.join('');
        }
      } else if (propName === 'TEL') {
        const cleaned = value.trim();
        if (isValidPhone(cleaned)) {
          const formatted = formatPhoneDisplay(cleaned);
          if (!phones.includes(formatted)) {
            phones.push(formatted);
          }
        }
      }
    }

    const displayName = (fnName || nName).trim();
    if (!displayName || phones.length === 0) continue;

    for (const phone of phones) {
      results.push({
        id: `vcf-${idx++}`,
        rawName: displayName,
        phone,
      });
    }
  }

  return results;
}

export function mergeRawEntries(
  existingStudents: Student[],
  classId: string,
  entries: Array<{ rawName: string; phone: string }>,
): { nextStudents: Student[]; addedCount: number; updatedCount: number } {
  const next = existingStudents.map((s) => ({ ...s }));
  let addedCount = 0;
  let updatedCount = 0;

  for (const entry of entries) {
    const { studentName, role } = parseKoreanParentName(entry.rawName);
    const formatted = formatPhoneDisplay(entry.phone);
    const found = next.find((s) => s.classId === classId && sameStudentName(s.name, studentName));

    if (found) {
      found.name = studentName;
      if (role === 'student') {
        found.studentPhone = formatted;
      } else if (role === 'dad') {
        found.dadPhone = formatted;
      } else if (!found.momPhone) {
        found.momPhone = formatted;
      } else if (found.momPhone !== formatted && !found.dadPhone) {
        found.dadPhone = formatted;
      } else {
        found.momPhone = formatted;
      }
      updatedCount++;
    } else {
      next.push({
        id: createId('stu'),
        classId,
        name: studentName,
        studentPhone: role === 'student' ? formatted : '',
        momPhone: role === 'mom' ? formatted : '',
        dadPhone: role === 'dad' ? formatted : '',
      });
      addedCount++;
    }
  }

  return { nextStudents: next, addedCount, updatedCount };
}
