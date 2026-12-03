/**
 * Guards applied to ticket text before it reaches an LLM.
 */

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
// 8+ digits, optionally with spaces, dashes, dots or parentheses, optional leading +.
const PHONE = /(?<!\w)\+?\d[\d\s().-]{6,}\d(?!\w)/g;
const CARD = /\b(?:\d[ -]?){13,19}\b/g;

/** Masks emails, card-like numbers and phone numbers so they are not sent to the LLM vendor. */
export function maskPii(text: string): string {
  return text
    .replace(EMAIL, '[email]')
    .replace(CARD, (m) => (m.replace(/\D/g, '').length >= 13 ? '[card number]' : m))
    .replace(PHONE, (m) => (m.replace(/\D/g, '').length >= 8 ? '[phone]' : m));
}

/**
 * Neutralises our own delimiter tags inside untrusted text, so a customer cannot "close"
 * the <ticket> block and smuggle in instructions that look like they come from us.
 */
export function neutraliseTags(text: string): string {
  return text.replace(/<\/?\s*(ticket|sources|source|message|system)\b[^>]*>/gi, '[tag removed]');
}

export const untrusted = (text: string) => neutraliseTags(maskPii(text));
