import { Capacitor, registerPlugin } from '@capacitor/core';
import type { GatewaySettings } from '../types';
import { cleanPhoneDigits } from './phone';

interface NativeSmsPluginInterface {
  checkSmsPermission(): Promise<{ granted: boolean }>;
  requestSmsPermission(): Promise<{ granted: boolean }>;
  requestPhoneStatePermission(): Promise<{ granted: boolean }>;
  openAppSettings(): Promise<void>;
  copyText(options: { text: string }): Promise<{ ok: boolean }>;
  dialPhone(options: { phone: string }): Promise<void>;
  exportBackupFile(options: {
    filename: string;
    content: string;
  }): Promise<{ ok: boolean; location?: string }>;
  sendSms(options: {
    phone: string;
    message: string;
    simNumber?: number;
  }): Promise<{ ok: boolean }>;
  getContacts(): Promise<{ contacts: Array<{ rawName: string; phone: string }> }>;
  consumePendingDeepLink(): Promise<{ url?: string }>;
  startGoogleOAuth(options: {
    clientId: string;
    scope?: string;
    prompt?: string;
  }): Promise<{ accessToken: string; expiresIn?: number }>;
}

const NativeSms = registerPlugin<NativeSmsPluginInterface>('NativeSms');

export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}

export async function checkNativeSmsPermission(): Promise<boolean> {
  if (!isNativeApp()) return false;
  try {
    const res = await NativeSms.checkSmsPermission();
    return Boolean(res.granted);
  } catch {
    return false;
  }
}

export async function requestNativeSmsPermission(): Promise<boolean> {
  if (!isNativeApp()) return false;
  try {
    const res = await NativeSms.requestSmsPermission();
    return Boolean(res.granted);
  } catch {
    return false;
  }
}

export async function requestNativePhoneStatePermission(): Promise<boolean> {
  if (!isNativeApp()) return false;
  try {
    const res = await NativeSms.requestPhoneStatePermission();
    return Boolean(res.granted);
  } catch {
    return false;
  }
}

export async function openNativeAppSettings(): Promise<void> {
  if (!isNativeApp()) return;
  try {
    await NativeSms.openAppSettings();
  } catch {
    // Ignore
  }
}

export async function copyTextNative(text: string): Promise<boolean> {
  if (isNativeApp()) {
    try {
      await NativeSms.copyText({ text });
      return true;
    } catch {
      // Fall through to navigator.clipboard
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export async function dialPhoneNative(phone: string): Promise<void> {
  const digits = cleanPhoneDigits(phone);
  if (!digits) return;
  if (isNativeApp()) {
    try {
      await NativeSms.dialPhone({ phone: digits });
      return;
    } catch {
      // Fallback
    }
  }
  window.location.href = `tel:${digits}`;
}

export async function exportBackupNative(
  filename: string,
  content: string,
): Promise<{ ok: boolean; location?: string; error?: string }> {
  if (isNativeApp()) {
    try {
      const res = await NativeSms.exportBackupFile({ filename, content });
      return { ok: true, location: res.location || filename };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : '백업 파일 저장에 실패했습니다.',
      };
    }
  }
  try {
    const blob = new Blob([content], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    return { ok: true, location: filename };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : '백업 파일 저장에 실패했습니다.',
    };
  }
}

export async function loadNativePhoneContacts(): Promise<
  Array<{ rawName: string; phone: string }>
> {
  if (!isNativeApp()) {
    throw new Error('안드로이드 설치 앱에서만 폰 연락처를 직접 불러올 수 있습니다.');
  }
  const res = await NativeSms.getContacts();
  return res.contacts || [];
}

export async function consumeNativeDeepLink(): Promise<string> {
  if (!isNativeApp()) return '';
  try {
    const res = await NativeSms.consumePendingDeepLink();
    return (res.url || '').trim();
  } catch {
    return '';
  }
}

export async function startNativeGoogleOAuth(
  clientId: string,
  prompt: string = 'select_account',
): Promise<{ accessToken: string; expiresIn: number }> {
  if (!isNativeApp()) {
    throw new Error('안드로이드 설치 앱(APK)에서 구글 로그인을 지원합니다.');
  }
  const res = await NativeSms.startGoogleOAuth({ clientId, prompt });
  if (!res.accessToken) {
    throw new Error('구글 인증 토큰을 받지 못했습니다.');
  }
  return {
    accessToken: res.accessToken,
    expiresIn: res.expiresIn || 3600,
  };
}

export interface SendSmsResult {
  ok: boolean;
  error?: string;
}

/**
 * Sends an SMS directly from the Android device SIM using native SmsManager.
 */
export async function sendSingleSms(
  settings: GatewaySettings,
  phone: string,
  message: string,
): Promise<SendSmsResult> {
  if (!isNativeApp()) {
    return {
      ok: false,
      error: '문자 직접 발송은 안드로이드 설치 앱(APK)에서 동작합니다.',
    };
  }

  const digits = cleanPhoneDigits(phone);
  if (!digits) {
    return { ok: false, error: '유효하지 않은 전화번호입니다.' };
  }

  try {
    await NativeSms.sendSms({
      phone: digits,
      message,
      simNumber: settings.simNumber || 0,
    });
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : '문자 발송에 실패했습니다.',
    };
  }
}

/**
 * Calculates Korean SMS/LMS byte length (ASCII = 1 byte, Hangul/Unicode = 2 bytes).
 * Standard Korean carrier threshold: <= 90 bytes = SMS, > 90 bytes = LMS.
 */
export function getSmsByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    bytes += text.charCodeAt(i) > 0x7f ? 2 : 1;
  }
  return bytes;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
