import * as XLSX from 'xlsx';
import {
  ChannelScrapeResponse,
  Contact,
  TelegramDialogSummary,
  TelegramLookupResult,
} from '../types';

export interface CountryDialCodeOption {
  code: string;
  label: string;
}

export const COUNTRY_DIAL_CODES: CountryDialCodeOption[] = [
  { code: '+880', label: 'Bangladesh (+880)' },
  { code: '+1', label: 'US / Canada (+1)' },
  { code: '+44', label: 'United Kingdom (+44)' },
  { code: '+91', label: 'India (+91)' },
  { code: '+92', label: 'Pakistan (+92)' },
  { code: '+971', label: 'UAE (+971)' },
  { code: '+966', label: 'Saudi Arabia (+966)' },
  { code: '+974', label: 'Qatar (+974)' },
  { code: '+965', label: 'Kuwait (+965)' },
  { code: '+968', label: 'Oman (+968)' },
  { code: '+973', label: 'Bahrain (+973)' },
  { code: '+60', label: 'Malaysia (+60)' },
  { code: '+65', label: 'Singapore (+65)' },
  { code: '+62', label: 'Indonesia (+62)' },
  { code: '+61', label: 'Australia (+61)' },
  { code: '+49', label: 'Germany (+49)' },
  { code: '+33', label: 'France (+33)' },
  { code: '+34', label: 'Spain (+34)' },
  { code: '+39', label: 'Italy (+39)' },
  { code: '+31', label: 'Netherlands (+31)' },
  { code: '+90', label: 'Turkey (+90)' },
  { code: '+81', label: 'Japan (+81)' },
  { code: '+82', label: 'South Korea (+82)' },
  { code: '+86', label: 'China (+86)' },
  { code: '+7', label: 'Russia (+7)' },
  { code: '+55', label: 'Brazil (+55)' },
  { code: '+52', label: 'Mexico (+52)' },
  { code: '+20', label: 'Egypt (+20)' },
  { code: '+27', label: 'South Africa (+27)' },
  { code: '+234', label: 'Nigeria (+234)' },
];

export const DEFAULT_COUNTRY_CODE_STORAGE_KEY = 'telepulse_default_country_code';

export function getSavedDefaultCountryCode(): string {
  try {
    const saved = window.localStorage.getItem(DEFAULT_COUNTRY_CODE_STORAGE_KEY);
    if (saved && /^\+[1-9]\d{0,3}$/.test(saved.trim())) {
      return saved.trim();
    }
  } catch {
    // ignore storage failures
  }
  return '+880';
}

export function saveDefaultCountryCode(code: string): void {
  try {
    if (code && /^\+[1-9]\d{0,3}$/.test(code.trim())) {
      window.localStorage.setItem(DEFAULT_COUNTRY_CODE_STORAGE_KEY, code.trim());
    } else if (!code) {
      window.localStorage.removeItem(DEFAULT_COUNTRY_CODE_STORAGE_KEY);
    }
  } catch {
    // ignore storage failures
  }
}

/**
 * Standardize local & international phone numbers to E.164 format
 */
export function normalizePhoneNumber(
  raw: string,
  defaultCountryDialCode?: string
): { formatted: string; isValid: boolean; countryCode: string } {
  const cleaned = String(raw || '').replace(/[^\d+]/g, '');
  if (!cleaned) return { formatted: '', isValid: false, countryCode: '' };

  let formatted = cleaned;
  const normalizedDial =
    defaultCountryDialCode && /^\+[1-9]\d{0,3}$/.test(defaultCountryDialCode.trim())
      ? defaultCountryDialCode.trim()
      : '';

  if (formatted.startsWith('+')) {
    formatted = '+' + formatted.slice(1).replace(/\D/g, '');
  } else if (formatted.startsWith('00')) {
    formatted = '+' + formatted.slice(2).replace(/\D/g, '');
  } else {
    const digits = formatted.replace(/\D/g, '');
    if (!digits) return { formatted: '', isValid: false, countryCode: '' };

    if (normalizedDial) {
      const dialDigits = normalizedDial.slice(1);
      if (digits.startsWith('0')) {
        formatted = normalizedDial + digits.replace(/^0+/, '');
      } else if (digits.startsWith(dialDigits) && digits.length >= dialDigits.length + 7) {
        formatted = '+' + digits;
      } else {
        formatted = normalizedDial + digits;
      }
    } else if (digits.length === 10 && /^[2-9]/.test(digits)) {
      formatted = '+1' + digits;
    } else {
      formatted = '+' + digits;
    }
  }

  // Strict E.164 check: 7–15 digits and cannot start with 0 after +
  const digitsOnly = formatted.slice(1);
  const isValid = /^[1-9]\d{6,14}$/.test(digitsOnly);

  let countryCode = 'International';
  if (formatted.startsWith('+880')) countryCode = 'Bangladesh (+880)';
  else if (formatted.startsWith('+1')) countryCode = 'US/CA (+1)';
  else if (formatted.startsWith('+44')) countryCode = 'UK (+44)';
  else if (formatted.startsWith('+971')) countryCode = 'UAE (+971)';
  else if (formatted.startsWith('+966')) countryCode = 'Saudi Arabia (+966)';
  else if (formatted.startsWith('+974')) countryCode = 'Qatar (+974)';
  else if (formatted.startsWith('+965')) countryCode = 'Kuwait (+965)';
  else if (formatted.startsWith('+968')) countryCode = 'Oman (+968)';
  else if (formatted.startsWith('+973')) countryCode = 'Bahrain (+973)';
  else if (formatted.startsWith('+60')) countryCode = 'Malaysia (+60)';
  else if (formatted.startsWith('+65')) countryCode = 'Singapore (+65)';
  else if (formatted.startsWith('+61')) countryCode = 'Australia (+61)';
  else if (formatted.startsWith('+62')) countryCode = 'Indonesia (+62)';
  else if (formatted.startsWith('+91')) countryCode = 'India (+91)';
  else if (formatted.startsWith('+92')) countryCode = 'Pakistan (+92)';
  else if (formatted.startsWith('+90')) countryCode = 'Turkey (+90)';
  else if (formatted.startsWith('+49')) countryCode = 'Germany (+49)';
  else if (formatted.startsWith('+33')) countryCode = 'France (+33)';
  else if (formatted.startsWith('+34')) countryCode = 'Spain (+34)';
  else if (formatted.startsWith('+39')) countryCode = 'Italy (+39)';
  else if (formatted.startsWith('+31')) countryCode = 'Netherlands (+31)';
  else if (formatted.startsWith('+41')) countryCode = 'Switzerland (+41)';
  else if (formatted.startsWith('+81')) countryCode = 'Japan (+81)';
  else if (formatted.startsWith('+82')) countryCode = 'South Korea (+82)';
  else if (formatted.startsWith('+86')) countryCode = 'China (+86)';
  else if (formatted.startsWith('+7')) countryCode = 'Russia (+7)';
  else if (formatted.startsWith('+55')) countryCode = 'Brazil (+55)';
  else if (formatted.startsWith('+52')) countryCode = 'Mexico (+52)';
  else if (formatted.startsWith('+20')) countryCode = 'Egypt (+20)';
  else if (formatted.startsWith('+27')) countryCode = 'South Africa (+27)';
  else if (formatted.startsWith('+234')) countryCode = 'Nigeria (+234)';

  return { formatted, isValid, countryCode };
}

/**
 * Local E.164 format validation helper (does not fabricate Telegram registration)
 */
export function checkTelegramNumber(
  rawInput: string,
  defaultCountryDialCode?: string
): TelegramLookupResult {
  const { formatted, isValid, countryCode } = normalizePhoneNumber(rawInput, defaultCountryDialCode);

  if (!isValid) {
    return {
      phoneNumber: rawInput,
      formattedNumber: formatted || rawInput,
      isValid: false,
      countryCode: 'Invalid',
      hasTelegram: false,
      status: 'invalid_format',
      verificationSource: 'Format Check Only',
      connected: false,
    };
  }

  return {
    phoneNumber: rawInput,
    formattedNumber: formatted,
    isValid: true,
    countryCode,
    hasTelegram: false,
    status: 'unverified',
    verificationSource: 'Format Check Only',
    connected: false,
    error: 'Format validated only. Connect an active Telegram MTProto account to verify registration.',
  };
}

/**
 * Batch format validation for raw phone strings
 */
export function batchFilterPhoneNumbers(
  rawLines: string[],
  defaultCountryDialCode?: string
): TelegramLookupResult[] {
  const uniqueItems = Array.from(
    new Set(rawLines.map((l) => l.trim()).filter((l) => l.length > 0))
  );
  return uniqueItems.map((item) => checkTelegramNumber(item, defaultCountryDialCode));
}

/**
 * Export results to genuine Excel (.xlsx) file
 */
export function exportToExcel(data: any[], fileName: string, sheetName: string = 'TelePulse_Data') {
  const worksheet = XLSX.utils.json_to_sheet(data);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);

  // Generate buffer and trigger download
  XLSX.writeFile(workbook, fileName.endsWith('.xlsx') ? fileName : `${fileName}.xlsx`);
}

/**
 * Export multiple categorized sheets into a single organized Excel (.xlsx) workbook
 */
export function exportMultiSheetExcel(
  sheets: Array<{ sheetName: string; rows: any[] }>,
  fileName: string
) {
  const workbook = XLSX.utils.book_new();
  const usedNames = new Set<string>();
  for (const sheet of sheets) {
    if (!sheet.rows || sheet.rows.length === 0) continue;
    const rawName = String(sheet.sheetName || 'Sheet').replace(/[\\/?*[\]:]/g, '_').slice(0, 31) || 'Sheet';
    let finalName = rawName;
    let suffix = 1;
    while (usedNames.has(finalName)) {
      const tail = `_${suffix++}`;
      finalName = `${rawName.slice(0, Math.max(1, 31 - tail.length))}${tail}`;
    }
    usedNames.add(finalName);
    const worksheet = XLSX.utils.json_to_sheet(sheet.rows);
    XLSX.utils.book_append_sheet(workbook, worksheet, finalName);
  }
  if (workbook.SheetNames.length === 0) {
    const emptySheet = XLSX.utils.json_to_sheet([]);
    XLSX.utils.book_append_sheet(workbook, emptySheet, 'Filtered_Contacts');
  }
  XLSX.writeFile(workbook, fileName.endsWith('.xlsx') ? fileName : `${fileName}.xlsx`);
}

/**
 * Export data to standard CSV
 */
export function exportToCSV(data: any[], fileName: string) {
  const safeRows = (Array.isArray(data) ? data : []).map((row) => {
    if (!row || typeof row !== 'object') return row;
    const next: Record<string, any> = {};
    for (const [key, val] of Object.entries(row)) {
      if (typeof val === 'string' && (/^[=@\t\r]/.test(val) || /^[+-][^0-9\s]/.test(val))) {
        next[key] = `'${val}`;
      } else {
        next[key] = val;
      }
    }
    return next;
  });
  const worksheet = XLSX.utils.json_to_sheet(safeRows);
  const csvContent = XLSX.utils.sheet_to_csv(worksheet);

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.setAttribute('href', url);
  link.setAttribute('download', fileName.endsWith('.csv') ? fileName : `${fileName}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

/**
 * Parse CSV or Excel file buffer into raw JSON rows
 */
export async function parseUploadedSpreadsheet(file: File): Promise<any[]> {
  const data = await file.arrayBuffer();
  const workbook = XLSX.read(data, { type: 'array' });
  const firstSheetName = workbook.SheetNames[0];
  const worksheet = workbook.Sheets[firstSheetName];
  const json = XLSX.utils.sheet_to_json(worksheet, { defval: '' });
  return json;
}

/**
 * Query MTProto Core API to check live Telegram registration
 */
export async function queryMTProtoNumber(
  phoneNumber: string,
  defaultCountryDialCode?: string
): Promise<TelegramLookupResult> {
  const { formatted, isValid, countryCode } = normalizePhoneNumber(
    phoneNumber,
    defaultCountryDialCode
  );
  if (!isValid) {
    return {
      phoneNumber,
      formattedNumber: formatted || phoneNumber,
      isValid: false,
      countryCode: 'Invalid',
      hasTelegram: false,
      status: 'invalid_format',
      verificationSource: 'MTProto Core Protocol',
      connected: false,
      error: 'Invalid phone format. Include country code or choose a default country dial code.',
    };
  }

  try {
    const res = await fetch('/api/mtproto/check-number', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        phoneNumber: formatted,
        defaultCountryCode: defaultCountryDialCode || undefined,
      }),
    });

    const data = await res.json().catch(() => ({}));

    if (res.ok && data?.connected !== false && data?.status !== 'unverified') {
      return {
        phoneNumber,
        formattedNumber: data.formattedNumber || formatted,
        isValid: true,
        countryCode,
        hasTelegram: Boolean(data.hasTelegram),
        telegramUid: data.telegramUid,
        telegramUsername: data.telegramUsername,
        profileName:
          data.profileName ||
          (data.firstName ? `${data.firstName} ${data.lastName || ''}`.trim() : undefined),
        status: data.hasTelegram ? 'active' : 'unregistered',
        verificationSource: 'MTProto Core Protocol',
        connected: true,
      };
    }

    return {
      phoneNumber,
      formattedNumber: data?.formattedNumber || formatted,
      isValid: true,
      countryCode,
      hasTelegram: false,
      status: 'unverified',
      verificationSource: 'MTProto Core Protocol',
      connected: false,
      error:
        data?.error ||
        'No live Telegram MTProto session connected. Connect an account in Telegram Accounts first.',
    };
  } catch (err: any) {
    return {
      phoneNumber,
      formattedNumber: formatted,
      isValid: true,
      countryCode,
      hasTelegram: false,
      status: 'unverified',
      verificationSource: 'MTProto Core Protocol',
      connected: false,
      error: err?.message || 'Unable to reach MTProto verification service.',
    };
  }
}

/**
 * Batch filter numbers using MTProto Core API (/api/mtproto/check-numbers)
 */
export async function batchFilterWithMTProto(
  rawLines: string[],
  defaultCountryDialCode?: string,
  preferredSessionId?: string
): Promise<TelegramLookupResult[]> {
  const uniqueItems = Array.from(
    new Set(rawLines.map((l) => l.trim()).filter((l) => l.length > 0))
  );
  if (uniqueItems.length === 0) return [];

  const preParsed = uniqueItems.map((raw) => {
    const norm = normalizePhoneNumber(raw, defaultCountryDialCode);
    return { raw, ...norm };
  });

  const validItems = preParsed.filter((p) => p.isValid);
  const resolvedByFormatted = new Map<string, TelegramLookupResult>();

  const chunkSize = 18;
  for (let i = 0; i < validItems.length; i += chunkSize) {
    const chunk = validItems.slice(i, i + chunkSize);
    try {
      const res = await fetch('/api/mtproto/check-numbers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phoneNumbers: chunk.map((c) => c.formatted),
          defaultCountryCode: defaultCountryDialCode || undefined,
          sessionId: preferredSessionId || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      const serverResults: any[] = Array.isArray(data?.results) ? data.results : [];

      if (serverResults.length > 0) {
        for (const sr of serverResults) {
          const key = String(sr.formattedNumber || sr.phone || '');
          const matchedMeta = chunk.find((c) => c.formatted === key) || chunk[0];
          const hasTg = Boolean(sr.hasTelegram);
          const status: TelegramLookupResult['status'] =
            sr.status === 'invalid_format'
              ? 'invalid_format'
              : hasTg
              ? 'active'
              : sr.status === 'unregistered' && sr.connected !== false
              ? 'unregistered'
              : 'unverified';
          resolvedByFormatted.set(key, {
            phoneNumber: matchedMeta?.raw || key,
            formattedNumber: key,
            isValid: status !== 'invalid_format',
            countryCode: matchedMeta?.countryCode || 'International',
            hasTelegram: hasTg,
            telegramUid: sr.telegramUid,
            telegramUsername: sr.telegramUsername,
            profileName:
              sr.profileName ||
              (sr.firstName ? `${sr.firstName} ${sr.lastName || ''}`.trim() : undefined),
            status,
            verificationSource: sr.verificationSource || 'MTProto Core Protocol',
            connected: sr.connected !== false && status !== 'unverified',
            error: sr.error || data?.error,
          });
        }
      } else {
        const errMsg =
          data?.error ||
          'No live Telegram MTProto session connected. Connect an account in Telegram Accounts or Telegram Settings first.';
        for (const item of chunk) {
          resolvedByFormatted.set(item.formatted, {
            phoneNumber: item.raw,
            formattedNumber: item.formatted,
            isValid: true,
            countryCode: item.countryCode,
            hasTelegram: false,
            status: 'unverified',
            verificationSource: 'MTProto Core Protocol',
            connected: false,
            error: errMsg,
          });
        }
      }
    } catch (err: any) {
      const errMsg = err?.message || 'Unable to reach MTProto batch verification service.';
      for (const item of chunk) {
        resolvedByFormatted.set(item.formatted, {
          phoneNumber: item.raw,
          formattedNumber: item.formatted,
          isValid: true,
          countryCode: item.countryCode,
          hasTelegram: false,
          status: 'unverified',
          verificationSource: 'MTProto Core Protocol',
          connected: false,
          error: errMsg,
        });
      }
    }
  }

  return preParsed.map((item) => {
    if (!item.isValid) {
      return {
        phoneNumber: item.raw,
        formattedNumber: item.formatted || item.raw,
        isValid: false,
        countryCode: 'Invalid',
        hasTelegram: false,
        status: 'invalid_format',
        verificationSource: 'MTProto Core Protocol',
        connected: false,
        error: 'Invalid phone format. Include country code or choose a default country dial code.',
      };
    }
    const found = resolvedByFormatted.get(item.formatted);
    if (found) {
      return { ...found, phoneNumber: item.raw };
    }
    return {
      phoneNumber: item.raw,
      formattedNumber: item.formatted,
      isValid: true,
      countryCode: item.countryCode,
      hasTelegram: false,
      status: 'unverified',
      verificationSource: 'MTProto Core Protocol',
      connected: false,
      error: 'Verification result unavailable for this number.',
    };
  });
}

export interface IdentifiedUsernameResult {
  formattedNumber: string;
  telegramUid?: string;
  telegramUsername?: string;
  profileName?: string;
  hasTelegram: boolean;
  identifiedVia: string;
}

/**
 * Identify Telegram @usernames for filtered/checked contacts via CRM, GramJS, and Telethon
 */
export async function identifyTelegramUsernames(
  entries: Array<{
    phoneNumber?: string;
    formattedNumber?: string;
    telegramUid?: string;
    telegramUsername?: string;
    profileName?: string;
    hasTelegram?: boolean;
  }>,
  preferredSessionId?: string
): Promise<{ success: boolean; identifiedCount: number; results: IdentifiedUsernameResult[]; error?: string }> {
  try {
    const res = await fetch('/api/mtproto/identify-usernames', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entries, sessionId: preferredSessionId || undefined }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) {
      return {
        success: false,
        identifiedCount: 0,
        results: [],
        error: data?.error || 'Could not identify Telegram usernames.',
      };
    }
    return {
      success: true,
      identifiedCount: Number(data.identifiedCount) || 0,
      results: Array.isArray(data.results) ? data.results : [],
    };
  } catch (err: any) {
    return {
      success: false,
      identifiedCount: 0,
      results: [],
      error: err?.message || 'Network error while identifying Telegram usernames.',
    };
  }
}

/**
 * Send live test text message from a specific Telegram Userbot account
 */
export async function sendUserbotTestMessage(
  sessionId: string,
  payload: { target: string; message: string; defaultCountryCode?: string }
): Promise<{
  success: boolean;
  sessionId?: string;
  sessionLabel?: string;
  target?: string;
  telegramUid?: string;
  telegramUsername?: string;
  latencyMs?: number;
  dcId?: number | null;
  serverAddress?: string;
  error?: string;
}> {
  try {
    const res = await fetch(`/api/userbots/${encodeURIComponent(sessionId)}/test-message`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    return data;
  } catch (e: any) {
    return { success: false, error: e?.message || 'Network request failed' };
  }
}

/**
 * Send MTProto Direct Message via backend
 */
export async function sendMTProtoDirectMessage(
  targetPhoneOrUsername: string,
  messageText: string
): Promise<{ success: boolean; messageId?: string | number; error?: string }> {
  try {
    const res = await fetch('/api/mtproto/send-message', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: targetPhoneOrUsername, message: messageText }),
    });
    const data = await res.json();
    return data;
  } catch (e: any) {
    return { success: false, error: e.message || 'Network request failed' };
  }
}

/**
 * Generate complete Telethon Python script and configuration files for local or server execution
 */
export function generateTelethonFiles(apiId: string, apiHash: string, phone: string, delaySec: number = 7) {
  const script = `# ==============================================================================
# TelePulse Enterprise - MTProto / Telethon Bulk Outreach Engine
# Protocol: Telegram MTProto 2.0 (Official Core Client)
# Note: Userbot implementation can initiate chats directly with phone numbers!
# ==============================================================================

import asyncio
import os
import sys
import csv
from telethon import TelegramClient, errors
from telethon.tl.types import InputPhoneContact
from telethon.tl.functions.contacts import ImportContactsRequest, DeleteContactsRequest

# MTProto API Credentials (obtain from https://my.telegram.org)
API_ID = int(os.getenv("TELEGRAM_API_ID", "${apiId || 'YOUR_API_ID'}"))
API_HASH = os.getenv("TELEGRAM_API_HASH", "${apiHash || 'YOUR_API_HASH'}")
PHONE_NUMBER = os.getenv("TELEGRAM_PHONE", "${phone || 'YOUR_PHONE'}")

# Anti-Ban Safety delay in seconds between messages
SAFE_DELAY_SECONDS = ${delaySec}

client = TelegramClient('telepulse_session', API_ID, API_HASH)

async def check_phone_registered(phone: str):
    """Check if a phone number is registered on Telegram using MTProto contacts import"""
    contact = InputPhoneContact(client_id=0, phone=phone, first_name="Contact", last_name="")
    try:
        result = await client(ImportContactsRequest([contact]))
        if result.users:
            user = result.users[0]
            # Clean up the contact so address book remains uncluttered
            try:
                await client(DeleteContactsRequest([user.id]))
            except Exception:
                pass
            return True, user
        return False, None
    except errors.FloodWaitError as e:
        print(f"[!] Flood wait error. Must wait {e.seconds} seconds.")
        await asyncio.sleep(e.seconds)
        return False, None
    except Exception as e:
        print(f"[x] Error checking {phone}: {e}")
        return False, None

async def send_direct_message(target_phone: str, message: str):
    """Send MTProto message to a phone number or contact"""
    has_tg, user = await check_phone_registered(target_phone)
    if not has_tg or not user:
        print(f"[-] {target_phone}: Not registered on Telegram.")
        return False

    try:
        print(f"[>] Sending message to {user.first_name} ({target_phone})...")
        await client.send_message(user.id, message)
        print(f"[+] Successfully delivered to {target_phone}!")
        return True
    except errors.FloodWaitError as e:
        print(f"[!] Flood wait required: {e.seconds} seconds. Pausing...")
        await asyncio.sleep(e.seconds)
        return False
    except errors.UserPrivacyRestrictedError:
        print(f"[-] {target_phone}: User's privacy settings prevent direct messaging.")
        return False
    except Exception as e:
        print(f"[x] Failed to send to {target_phone}: {e}")
        return False

async def main():
    print("==================================================")
    print(" TelePulse MTProto / Telethon Bulk Campaign Runner")
    print("==================================================")
    await client.start(phone=PHONE_NUMBER)
    me = await client.get_me()
    print(f"[OK] Authenticated as: {me.first_name} (@{me.username or 'No handle'}) [ID: {me.id}]")

    numbers_to_send = [
        "+14155552671",
        "+33612345678",
        "+4915201234567",
    ]

    message_template = "Hello! 🚀 TelePulse notification. Visit https://telepulse.enterprise for your report."

    print(f"[*] Dispatching to {len(numbers_to_send)} target numbers with {SAFE_DELAY_SECONDS}s anti-ban delay...")
    for idx, phone in enumerate(numbers_to_send, 1):
        print(f"\\n[{idx}/{len(numbers_to_send)}] Target: {phone}")
        success = await send_direct_message(phone, message_template)
        if idx < len(numbers_to_send):
            print(f"[*] Sleeping for {SAFE_DELAY_SECONDS} seconds to protect account deliverability...")
            await asyncio.sleep(SAFE_DELAY_SECONDS)

    print("\\n[DONE] Campaign completed successfully!")

if __name__ == '__main__':
    asyncio.run(main())
`;

  const requirements = `telethon>=1.36.0\npython-dotenv>=1.0.0\n`;
  const envFile = `TELEGRAM_API_ID=${apiId || 'YOUR_API_ID'}\nTELEGRAM_API_HASH=${apiHash || 'YOUR_API_HASH'}\nTELEGRAM_PHONE=${phone || 'YOUR_PHONE'}\n`;
  const readme = `# TelePulse MTProto / Telethon Quickstart Guide

## Setup Instructions:
1. Ensure Python 3.8+ is installed (https://python.org).
2. Open a terminal and install dependencies:
   \`\`\`bash
   pip install -r requirements.txt
   \`\`\`
3. Run the worker script:
   \`\`\`bash
   python telethon_sender.py
   \`\`\`
4. On first launch, enter the Telegram verification code (OTP) sent to your phone (and your 2FA password if enabled).
5. Your local session file will be saved so messages can dispatch directly over Telegram MTProto.
`;

  return { script, requirements, envFile, readme };
}

/**
 * Download a sample Excel (.xlsx) sheet pre-formatted for direct bulk SMS / phone dispatch
 */
export function downloadSampleSmsExcelTemplate() {
  const sampleRows = [
    { Phone: '+8801711000001', Name: 'Rahim Uddin', Country: 'Bangladesh', Order_ID: 'ORD-1001' },
    { Phone: '+971501234567', Name: 'Tariq Al-Mansoor', Country: 'UAE', Order_ID: 'ORD-1002' },
    { Phone: '+447911123456', Name: 'Oliver Bennett', Country: 'UK', Order_ID: 'ORD-1003' },
    { Phone: '+14155550199', Name: 'Sarah Jenkins', Country: 'USA', Order_ID: 'ORD-1004' },
    { Phone: '+60123456789', Name: 'Aiman Hakim', Country: 'Malaysia', Order_ID: 'ORD-1005' },
  ];
  exportToExcel(sampleRows, 'TelePulse_International_Bulk_Template', 'Phone_List');
}

/**
 * Send a single direct test SMS via configured SMS gateway slot
 */
export async function sendDirectSmsTest(payload: {
  slotId: string;
  to: string;
  message: string;
}): Promise<{ success: boolean; error?: string; detail?: string }> {
  try {
    const res = await fetch('/api/sms/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return await res.json();
  } catch (err: any) {
    return { success: false, error: err?.message || 'SMS test request failed.' };
  }
}

export interface TelegramDcOptionInfo {
  id: number;
  ipAddress: string;
  port: number;
  ipv6: boolean;
  mediaOnly: boolean;
  tcpoOnly: boolean;
  cdn: boolean;
  static: boolean;
  isActiveThisDc: boolean;
}

export interface LiveTelegramDcConfig {
  thisDc: number;
  nearestDc: number | null;
  country: string;
  testMode: boolean;
  date: string | null;
  expires: string | null;
  dcTxtDomainName: string | null;
  dcOptions: TelegramDcOptionInfo[];
}

export interface ConfiguredAppDcInfo {
  dcId: number | null;
  dcServer: string;
  proxyEnabled: boolean;
  source: string;
  apiId: string;
}

export interface DcComparisonAnalysis {
  status: 'matched' | 'mismatch' | 'unconfigured';
  matchesDcId: boolean;
  matchesNearestDc: boolean;
  matchesPrimaryEndpoint: boolean;
  testModeMismatch: boolean;
  livePrimaryEndpoint: string | null;
  summary: string;
  differences: string[];
}

export interface MTProtoDiagnosticStep {
  step: string;
  ok: boolean;
  detail: string;
  durationMs: number;
}

export interface MTProtoDiagnosticResult {
  ok: boolean;
  dcReachable: boolean;
  pingOk: boolean;
  sessionAuthorized: boolean;
  statusCode: number;
  errorCategory:
    | 'none'
    | 'otp_required'
    | '401_unauthorized'
    | '403_forbidden'
    | '429_rate_limit'
    | 'network_error'
    | 'validation_error'
    | 'mtproto_error';
  statusLabel: string;
  errorCode: number | null;
  errorMessage: string | null;
  floodWaitSeconds?: number;
  apiId: string;
  apiHashMasked: string;
  hasServerApiHash: boolean;
  phone: string;
  dcId: number | null;
  nearestDcId: number | null;
  dcServer: string;
  country: string;
  latencyMs: number;
  pongReceived: boolean;
  account: any | null;
  steps: MTProtoDiagnosticStep[];
  configuredDc?: ConfiguredAppDcInfo;
  liveDcConfig?: LiveTelegramDcConfig | null;
  dcComparison?: DcComparisonAnalysis;
  checkedAt: string;
}

export interface MTProtoInitLogEntry {
  id: string;
  timestamp: string;
  action:
    | 'diagnostic_ping'
    | 'test_connection'
    | 'otp_request'
    | 'otp_sign_in'
    | 'connect_session'
    | 'auto_reconnect'
    | 'session_ping'
    | 'dispatch_error';
  result: 'success' | 'partial' | 'failed';
  resultLabel: string;
  errorCode: number | null;
  errorMessage: string | null;
  dc: string;
  dcId: number | null;
  apiId: string;
  phone: string;
  latencyMs: number;
  stackTrace?: string | null;
  errorDetails?: Record<string, unknown> | null;
}

export interface TelegramDcConfigResponse {
  ok: boolean;
  checkedAt: string;
  configuredDc: ConfiguredAppDcInfo;
  liveDcConfig: LiveTelegramDcConfig | null;
  dcComparison: DcComparisonAnalysis;
  errorCode: number | null;
  errorMessage: string | null;
}

/**
 * Diagnostic ping test against Telegram MTProto API using the active API ID & Hash.
 * Logs full structured response and HTTP/RPC error classification (401 / 403 / 429) to developer console.
 */
export async function runMTProtoHealthDiagnostic(params?: {
  apiId?: string;
  apiHash?: string;
  phone?: string;
  sessionId?: string;
  source?: 'diagnostic_ping' | 'test_connection';
}): Promise<MTProtoDiagnosticResult> {
  const checkedAt = new Date().toISOString();
  try {
    const res = await fetch('/api/mtproto/diagnose', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(params?.apiId?.trim() ? { apiId: params.apiId.trim() } : {}),
        ...(params?.apiHash?.trim() ? { apiHash: params.apiHash.trim() } : {}),
        ...(params?.phone?.trim() ? { phone: params.phone.trim() } : {}),
        ...(params?.sessionId?.trim() ? { sessionId: params.sessionId.trim() } : {}),
        ...(params?.source ? { source: params.source } : {}),
      }),
    });
    const data: MTProtoDiagnosticResult = await res.json();

    console.groupCollapsed(
      `[TelePulse MTProto Diagnostic] ${data.statusLabel} | DC ${data.dcId ?? '—'} | ${data.latencyMs}ms`
    );
    console.log('Full Diagnostic Response:', data);
    if (data.errorCategory === '401_unauthorized') {
      console.error('401 Unauthorized Detected:', data.errorMessage);
    } else if (data.errorCategory === '403_forbidden') {
      console.error('403 Forbidden Detected:', data.errorMessage);
    } else if (data.errorCategory === '429_rate_limit') {
      console.warn(
        `429 API Rate Limit Detected (Wait ${data.floodWaitSeconds ?? '?'}s):`,
        data.errorMessage
      );
    } else if (!data.ok || !data.sessionAuthorized) {
      console.warn('MTProto Diagnostic Notice:', data.errorMessage || data.statusLabel);
    } else {
      console.info('MTProto Ping & Session Health OK:', {
        dcId: data.dcId,
        dcServer: data.dcServer,
        latencyMs: data.latencyMs,
      });
    }
    console.groupEnd();

    return data;
  } catch (err: any) {
    const fallback: MTProtoDiagnosticResult = {
      ok: false,
      dcReachable: false,
      pingOk: false,
      sessionAuthorized: false,
      statusCode: 502,
      errorCategory: 'network_error',
      statusLabel: '502 Diagnostic Request Failed',
      errorCode: 502,
      errorMessage: err?.message || 'Unable to reach /api/mtproto/diagnose endpoint.',
      apiId: params?.apiId || '',
      apiHashMasked: '',
      hasServerApiHash: false,
      phone: params?.phone || '',
      dcId: null,
      nearestDcId: null,
      dcServer: '',
      country: '',
      latencyMs: 0,
      pongReceived: false,
      account: null,
      steps: [
        {
          step: 'Client -> Server Diagnostic Request',
          ok: false,
          detail: err?.message || 'Network failure',
          durationMs: 0,
        },
      ],
      checkedAt,
    };
    console.error('[TelePulse MTProto Diagnostic] Request Error:', fallback);
    return fallback;
  }
}

export async function fetchTelegramDcConfig(): Promise<TelegramDcConfigResponse | null> {
  try {
    const res = await fetch('/api/mtproto/dc-config');
    const data: TelegramDcConfigResponse = await res.json();
    return data;
  } catch {
    return null;
  }
}

export async function fetchMTProtoInitLogs(): Promise<MTProtoInitLogEntry[]> {
  try {
    const res = await fetch('/api/mtproto/logs');
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data?.logs) ? data.logs : [];
  } catch {
    return [];
  }
}

export async function clearMTProtoInitLogs(): Promise<void> {
  try {
    await fetch('/api/mtproto/logs', { method: 'DELETE' });
  } catch {}
}

/**
 * Export MTProto initialization logs—including stack traces, full error objects,
 * and current Data Center comparison snapshot—as a formatted JSON file.
 */
export async function exportMTProtoInitLogsToJson(
  clientLogs: MTProtoInitLogEntry[],
  latestDiagnostic?: MTProtoDiagnosticResult | null
): Promise<void> {
  let exportPayload: Record<string, unknown>;
  try {
    const res = await fetch('/api/mtproto/logs/export');
    if (res.ok) {
      const serverData = await res.json();
      const serverLogs: MTProtoInitLogEntry[] = Array.isArray(serverData?.logs)
        ? serverData.logs
        : [];
      const seen = new Set(serverLogs.map((l) => l.id));
      const mergedLogs = [
        ...serverLogs,
        ...clientLogs.filter((l) => l?.id && !seen.has(l.id)),
      ];
      exportPayload = {
        ...serverData,
        exportedAt: new Date().toISOString(),
        totalLogs: mergedLogs.length,
        latestClientDiagnostic: latestDiagnostic || serverData.dcSnapshot || null,
        logs: mergedLogs,
      };
    } else {
      throw new Error(`HTTP ${res.status}`);
    }
  } catch {
    exportPayload = {
      exportedAt: new Date().toISOString(),
      service: 'TelePulse MTProto Initialization Diagnostics',
      latestClientDiagnostic: latestDiagnostic || null,
      totalLogs: clientLogs.length,
      logs: clientLogs,
    };
  }

  const jsonString = JSON.stringify(exportPayload, null, 2);
  const blob = new Blob([jsonString], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  link.href = url;
  link.download = `telepulse-mtproto-init-logs-${stamp}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export type OtpGatewayEventType =
  | 'gateway_connected'
  | 'otp_request_sent'
  | 'sms_code_received'
  | 'otp_resend_requested'
  | 'handshake_complete'
  | 'otp_error';

export interface OtpGatewayEvent {
  id: string;
  timestamp: string;
  source: 'websocket' | 'mtproto_api' | 'sms_webhook' | 'simulator';
  eventType: OtpGatewayEventType;
  phone: string;
  dcId: number | null;
  deliveryChannel: string;
  otpCode?: string;
  handshakeCompleted: boolean;
  simulated: boolean;
  message: string;
  payload?: Record<string, unknown>;
}

export interface OtpHandshakeState {
  phase: 'idle' | 'awaiting_code' | 'code_received' | 'handshake_complete' | 'error';
  handshakeCompleted: boolean;
  phone: string;
  dcId: number | null;
  deliveryChannel: string;
  simulated: boolean;
  lastEventAt: string | null;
  completedAt: string | null;
  message: string;
}

export async function fetchOtpGatewayEvents(): Promise<{
  events: OtpGatewayEvent[];
  handshakeState: OtpHandshakeState | null;
}> {
  try {
    const res = await fetch('/api/otp-gateway/events');
    if (!res.ok) return { events: [], handshakeState: null };
    const data = await res.json();
    return {
      events: Array.isArray(data?.events) ? data.events : [],
      handshakeState: data?.handshakeState || null,
    };
  } catch {
    return { events: [], handshakeState: null };
  }
}

export async function clearOtpGatewayEvents(): Promise<{
  events: OtpGatewayEvent[];
  handshakeState: OtpHandshakeState | null;
}> {
  try {
    const res = await fetch('/api/otp-gateway/events', { method: 'DELETE' });
    if (!res.ok) return { events: [], handshakeState: null };
    const data = await res.json();
    return {
      events: Array.isArray(data?.events) ? data.events : [],
      handshakeState: data?.handshakeState || null,
    };
  } catch {
    return { events: [], handshakeState: null };
  }
}

export async function triggerSimulatedOtp(phone?: string): Promise<{
  success: boolean;
  phone?: string;
  otpCode?: string;
  handshakeState?: OtpHandshakeState;
  error?: string;
}> {
  try {
    const res = await fetch('/api/otp-gateway/simulate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(phone ? { phone } : {}),
    });
    return await res.json();
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to trigger simulated OTP.' };
  }
}

export async function resendUserbotOtpCode(sessionId: string): Promise<{
  success: boolean;
  sessionId?: string;
  phoneCodeHash?: string;
  isCodeViaApp?: boolean;
  deliveryChannel?: string;
  nextDeliveryChannel?: string | null;
  resendTimeoutSec?: number;
  message?: string;
  error?: string;
}> {
  try {
    const res = await fetch('/api/userbots/resend-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId }),
    });
    return await res.json();
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to resend Telegram OTP.' };
  }
}

export async function cancelUserbotOtp(sessionId: string): Promise<void> {
  if (!sessionId) return;
  try {
    await fetch('/api/userbots/cancel-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId }),
    });
  } catch {}
}

export async function pingUserbotSession(sessionId: string): Promise<{
  success: boolean;
  diagnostic?: MTProtoDiagnosticResult;
  userbot?: any;
  error?: string;
}> {
  try {
    const res = await fetch(`/api/userbots/${encodeURIComponent(sessionId)}/ping`, {
      method: 'POST',
    });
    return await res.json();
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to ping MTProto session.' };
  }
}

export async function fetchMtprotoDialogs(sessionId?: string): Promise<{
  success: boolean;
  connected: boolean;
  sessionId?: string;
  sessionLabel?: string;
  dialogs: TelegramDialogSummary[];
  error?: string;
}> {
  try {
    const qs = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : '';
    const res = await fetch(`/api/mtproto/dialogs${qs}`);
    const data = await res.json().catch(() => ({}));
    return {
      success: Boolean(data?.success),
      connected: Boolean(data?.connected),
      sessionId: data?.sessionId,
      sessionLabel: data?.sessionLabel,
      dialogs: Array.isArray(data?.dialogs) ? data.dialogs : [],
      error: data?.error,
    };
  } catch (err: any) {
    return {
      success: false,
      connected: false,
      dialogs: [],
      error: err?.message || 'Unable to load joined Telegram channels & groups.',
    };
  }
}

export interface ScrapeChannelParams {
  target: string;
  sessionId?: string;
  mode?: 'auto' | 'participants' | 'deep_search' | 'recent_senders';
  filter?: 'all' | 'admins' | 'search';
  searchQuery?: string;
  limit?: number;
  excludeBots?: boolean;
  excludeDeleted?: boolean;
  onlyWithUsernameOrPhone?: boolean;
  autoJoinPublic?: boolean;
}

export async function scrapeTelegramChannelOrGroup(
  params: ScrapeChannelParams
): Promise<ChannelScrapeResponse> {
  try {
    const res = await fetch('/api/mtproto/scrape-channel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    const data = await res.json().catch(() => ({}));
    return {
      success: Boolean(data?.success),
      connected: Boolean(data?.connected),
      error: data?.error,
      sessionId: data?.sessionId,
      sessionLabel: data?.sessionLabel,
      usedMethod: data?.usedMethod,
      extractionNote: data?.extractionNote,
      channelInfo: data?.channelInfo,
      stats: data?.stats,
      members: Array.isArray(data?.members) ? data.members : [],
    };
  } catch (err: any) {
    return {
      success: false,
      connected: false,
      error: err?.message || 'Unable to reach channel/group scraper endpoint.',
      members: [],
    };
  }
}


