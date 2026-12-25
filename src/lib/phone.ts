/**
 * Phone number formatting and Korean E.164 normalization utilities.
 */

export function cleanPhoneDigits(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  let digits = trimmed.replace(/[^\d+]/g, '');

  // Convert +82 or 82 prefix back to 0-prefixed local Korean format for display
  if (digits.startsWith('+82')) {
    digits = '0' + digits.slice(3);
  } else if (digits.startsWith('82') && digits.length >= 11) {
    digits = '0' + digits.slice(2);
  }

  return digits.replace(/\D/g, '');
}

export function formatPhoneDisplay(raw: string): string {
  const digits = cleanPhoneDigits(raw);
  if (!digits) return '';

  if (digits.length === 11) {
    return `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`;
  }
  if (digits.length === 10) {
    if (digits.startsWith('02')) {
      return `${digits.slice(0, 2)}-${digits.slice(2, 6)}-${digits.slice(6)}`;
    }
    return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  if (digits.length === 9 && digits.startsWith('02')) {
    return `${digits.slice(0, 2)}-${digits.slice(2, 5)}-${digits.slice(5)}`;
  }
  return digits;
}

export function toE164Korea(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  // Already international (non-KR or KR)
  if (trimmed.startsWith('+')) {
    const cleaned = '+' + trimmed.slice(1).replace(/\D/g, '');
    // Fix +82010... mistake -> +8210...
    if (cleaned.startsWith('+820')) {
      return '+82' + cleaned.slice(4);
    }
    return cleaned;
  }

  const digits = cleanPhoneDigits(trimmed);
  if (!digits) return '';

  if (digits.startsWith('0')) {
    return `+82${digits.slice(1)}`;
  }
  return `+82${digits}`;
}

export function isValidPhone(raw: string): boolean {
  const digits = cleanPhoneDigits(raw);
  return digits.length >= 9 && digits.length <= 12;
}
