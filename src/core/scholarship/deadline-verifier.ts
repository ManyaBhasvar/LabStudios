import type {
  DeadlineStatus,
  DeadlineVerificationResult,
} from "@/core/scholarship/schemas";

const MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const CLOSED_RE =
  /\b(closed|expired|ended|discontinued|suspended|last date passed|applications closed|portal closed)\b/i;
const UPCOMING_RE =
  /\b(coming soon|opening soon|upcoming|not yet open|yet to open|to be announced|tba|shortly)\b/i;
const ROLLING_RE = /\b(rolling|open all year|year[- ]round|ongoing applications)\b/i;
const OPEN_SIGNAL_RE =
  /\b(open|accepting|apply|invite|last date|deadline|submit|closing date|live)\b/i;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function buildValidIsoDate(year: number, month: number, day: number): string | null {
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

export function parseStrictScholarshipDate(input: {
  rawDeadline?: string | null;
  parsedIsoDate?: string | null;
}): {
  isoDate: string | null;
  ambiguous: boolean;
  missingYear: boolean;
  reason?: string;
} {
  if (input.rawDeadline?.trim() && input.parsedIsoDate) {
    const rawParsed = parseStrictScholarshipDate({ rawDeadline: input.rawDeadline });
    if (rawParsed.missingYear || rawParsed.ambiguous) return rawParsed;
    if (rawParsed.isoDate && rawParsed.isoDate !== input.parsedIsoDate.trim()) {
      return { isoDate: null, ambiguous: true, missingYear: false,
        reason: "Proposed ISO date conflicts with the explicit source deadline." };
    }
  }
  if (input.parsedIsoDate && /^\d{4}-\d{2}-\d{2}$/.test(input.parsedIsoDate.trim())) {
    const [y, m, d] = input.parsedIsoDate.trim().split("-").map(Number);
    const valid = buildValidIsoDate(y, m, d);
    if (valid) {
      return { isoDate: valid, ambiguous: false, missingYear: false };
    }
  }

  const raw = input.rawDeadline?.trim() ?? "";
  if (!raw) {
    return { isoDate: null, ambiguous: false, missingYear: false };
  }

  // ISO YYYY-MM-DD inside raw string
  const isoMatch = raw.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (isoMatch) {
    const valid = buildValidIsoDate(
      Number(isoMatch[1]),
      Number(isoMatch[2]),
      Number(isoMatch[3])
    );
    if (valid) {
      return { isoDate: valid, ambiguous: false, missingYear: false };
    }
  }

  // Unambiguous DD Month YYYY (e.g. "15 October 2026" or "15th Oct, 2026")
  const dmyWordMatch = raw.match(
    /\b(\d{1,2})(?:st|nd|rd|th)?[\s,-]+([A-Za-z]+)[\s,-]+(\d{4})\b/
  );
  if (dmyWordMatch) {
    const month = MONTHS[dmyWordMatch[2].toLowerCase()];
    if (month) {
      const valid = buildValidIsoDate(
        Number(dmyWordMatch[3]),
        month,
        Number(dmyWordMatch[1])
      );
      if (valid) {
        return { isoDate: valid, ambiguous: false, missingYear: false };
      }
    }
  }

  // Unambiguous Month DD, YYYY (e.g. "October 15, 2026")
  const mdyWordMatch = raw.match(
    /\b([A-Za-z]+)[\s,-]+(\d{1,2})(?:st|nd|rd|th)?[\s,-]+(\d{4})\b/
  );
  if (mdyWordMatch) {
    const month = MONTHS[mdyWordMatch[1].toLowerCase()];
    if (month) {
      const valid = buildValidIsoDate(
        Number(mdyWordMatch[3]),
        month,
        Number(mdyWordMatch[2])
      );
      if (valid) {
        return { isoDate: valid, ambiguous: false, missingYear: false };
      }
    }
  }

  // Slash / dash numeric date like 05/06/2026 or 25/10/2026
  const numericSlashMatch = raw.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/);
  if (numericSlashMatch) {
    const a = Number(numericSlashMatch[1]);
    const b = Number(numericSlashMatch[2]);
    const year = Number(numericSlashMatch[3]);
    if (a > 12 && b <= 12) {
      const valid = buildValidIsoDate(year, b, a);
      if (valid) return { isoDate: valid, ambiguous: false, missingYear: false };
    }
    if (b > 12 && a <= 12) {
      const valid = buildValidIsoDate(year, a, b);
      if (valid) return { isoDate: valid, ambiguous: false, missingYear: false };
    }
    if (a <= 12 && b <= 12) {
      return {
        isoDate: null,
        ambiguous: true,
        missingYear: false,
        reason: `Numeric date "${raw}" is ambiguous (DD/MM vs MM/DD).`,
      };
    }
  }

  // Month + Day WITHOUT a 4-digit year -> NEVER invent the year!
  const monthWithoutYearA = raw.match(
    /\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)\b/
  );
  const monthWithoutYearB = raw.match(
    /\b([A-Za-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?\b/
  );
  if (
    (monthWithoutYearA && MONTHS[monthWithoutYearA[2].toLowerCase()]) ||
    (monthWithoutYearB && MONTHS[monthWithoutYearB[1].toLowerCase()])
  ) {
    return {
      isoDate: null,
      ambiguous: false,
      missingYear: true,
      reason: `Deadline "${raw}" omits an explicit year; cannot assume cycle year.`,
    };
  }

  return { isoDate: null, ambiguous: false, missingYear: false };
}

export function verifyScholarshipDeadline(params: {
  rawDeadline?: string | null;
  parsedIsoDate?: string | null;
  applicationStatusHint?: "open" | "closed" | "upcoming" | "rolling" | "unknown";
  cycleNote?: string | null;
  now?: Date;
}): DeadlineVerificationResult {
  const now = params.now ?? new Date();
  const rawDeadline = params.rawDeadline?.trim() || null;
  const hint = params.applicationStatusHint ?? "unknown";
  const combinedText = `${rawDeadline ?? ""} ${params.cycleNote ?? ""}`.trim();

  const parsed = parseStrictScholarshipDate({
    rawDeadline,
    parsedIsoDate: params.parsedIsoDate,
  });

  if (parsed.missingYear) {
    return {
      rawDeadline,
      parsedIsoDate: null,
      status: "unknown",
      reason:
        parsed.reason ??
        "Deadline omits explicit calendar year and cannot be reliably classified.",
      checkedAt: now.toISOString(),
    };
  }

  if (parsed.ambiguous) {
    return {
      rawDeadline,
      parsedIsoDate: null,
      status: "requires_review",
      reason: parsed.reason ?? "Ambiguous numeric deadline format requires review.",
      checkedAt: now.toISOString(),
    };
  }

  if (hint === "closed" || CLOSED_RE.test(combinedText)) {
    return {
      rawDeadline,
      parsedIsoDate: parsed.isoDate,
      status: "expired",
      reason: "Extracted portal text explicitly states applications are closed/expired.",
      checkedAt: now.toISOString(),
    };
  }

  if (hint === "upcoming" || UPCOMING_RE.test(combinedText)) {
    return {
      rawDeadline,
      parsedIsoDate: parsed.isoDate,
      status: "upcoming",
      reason:
        "Extracted portal text indicates applications are upcoming or not yet open.",
      checkedAt: now.toISOString(),
    };
  }

  if (parsed.isoDate) {
    const todayUtcIso = now.toISOString().slice(0, 10);
    if (parsed.isoDate < todayUtcIso) {
      return {
        rawDeadline,
        parsedIsoDate: parsed.isoDate,
        status: "expired",
        reason: `Deadline ${parsed.isoDate} is earlier than current verification date ${todayUtcIso}.`,
        checkedAt: now.toISOString(),
      };
    }

    // Do NOT assume open solely from a future date when portal status is genuinely unknown
    const hasOpenEvidence =
      hint === "open" ||
      hint === "rolling" ||
      OPEN_SIGNAL_RE.test(combinedText);

    const status: DeadlineStatus = hasOpenEvidence ? "open" : "requires_review";
    return {
      rawDeadline,
      parsedIsoDate: parsed.isoDate,
      status,
      reason: hasOpenEvidence
        ? `Deadline ${parsed.isoDate} is on or after ${todayUtcIso} with active portal deadline indicators.`
        : `Date ${parsed.isoDate} is in the future, but extracted text did not confirm whether the portal is currently accepting applications.`,
      checkedAt: now.toISOString(),
    };
  }

  if (hint === "rolling" || ROLLING_RE.test(combinedText)) {
    return {
      rawDeadline,
      parsedIsoDate: null,
      status: "open",
      reason: "Extracted text explicitly specifies rolling or ongoing applications.",
      checkedAt: now.toISOString(),
    };
  }

  return {
    rawDeadline,
    parsedIsoDate: null,
    status: "unknown",
    reason: rawDeadline
      ? `Could not verify an exact deadline from "${rawDeadline}".`
      : "No application deadline stated in extracted source.",
    checkedAt: now.toISOString(),
  };
}
