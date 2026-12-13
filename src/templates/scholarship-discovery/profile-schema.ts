import { z } from "zod";

export const EDUCATION_LEVELS = [
  "middle_school",
  "high_school",
  "higher_secondary",
  "undergraduate",
  "postgraduate",
  "doctoral",
  "diploma",
  "vocational",
  "other",
] as const;

export type EducationLevel = (typeof EDUCATION_LEVELS)[number];

export const SCORE_SCALES = [
  "percentage",
  "gpa_4",
  "gpa_10",
  "letter",
  "other",
] as const;

export type ScoreScale = (typeof SCORE_SCALES)[number];

export const SCHOLARSHIP_TYPES = [
  "merit",
  "need_based",
  "educational_support",
  "stem",
  "minority",
  "women",
  "research",
  "other",
] as const;

export type ScholarshipTypePreference = (typeof SCHOLARSHIP_TYPES)[number];

const FORBIDDEN_PII_KEYS = [
  "fullName",
  "full_name",
  "legalName",
  "homeAddress",
  "home_address",
  "streetAddress",
  "governmentId",
  "government_id",
  "aadhaar",
  "ssn",
  "passportNumber",
  "bankAccount",
  "bank_account",
  "schoolId",
  "school_id",
  "phone",
  "phoneNumber",
  "email",
  "emailAddress",
] as const;

export const academicScoreSchema = z
  .object({
    value: z.number().finite().min(0).max(100),
    scale: z.enum(SCORE_SCALES),
    rawLabel: z.string().trim().min(1).max(40).optional(),
  })
  .strict();

export type AcademicScore = z.infer<typeof academicScoreSchema>;

export const householdIncomeSchema = z
  .object({
    amount: z.number().finite().min(0).max(1_000_000_000),
    currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/),
    period: z.enum(["annual", "monthly"]).default("annual"),
  })
  .strict();

export type HouseholdIncome = z.infer<typeof householdIncomeSchema>;

export const studentProfileSchema = z
  .object({
    country: z.string().trim().min(2).max(100),
    stateOrRegion: z.string().trim().min(1).max(100).nullable().optional(),
    educationLevel: z.enum(EDUCATION_LEVELS),
    academicYearOrClass: z.string().trim().min(1).max(60).nullable().optional(),
    streamOrMajor: z.string().trim().min(1).max(120).nullable().optional(),
    intendedFieldOfStudy: z.string().trim().min(1).max(120).nullable().optional(),
    academicScore: academicScoreSchema.nullable().optional(),
    citizenshipOrResidency: z.string().trim().min(2).max(100).nullable().optional(),
    studyDestination: z.string().trim().min(2).max(100).nullable().optional(),
    scholarshipScope: z
      .enum(["domestic", "international", "both"])
      .nullable()
      .optional(),
    scholarshipTypes: z
      .array(z.enum(SCHOLARSHIP_TYPES))
      .max(8)
      .optional(),
    householdIncome: householdIncomeSchema.nullable().optional(),
    isSyntheticDemo: z.boolean().optional().default(false),
    demoLabel: z.string().trim().max(120).optional(),
  })
  .strict()
  .superRefine((profile, ctx) => {
    const asRecord = profile as Record<string, unknown>;
    for (const key of FORBIDDEN_PII_KEYS) {
      if (key in asRecord && asRecord[key] !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: `Personal identifier "${key}" is prohibited in student profiles.`,
        });
      }
    }

    if (profile.academicScore) {
      const { value, scale } = profile.academicScore;
      if (scale === "gpa_4" && value > 4.0) {
        ctx.addIssue({
          code: "custom",
          path: ["academicScore", "value"],
          message: "GPA on a 4.0 scale cannot exceed 4.0.",
        });
      } else if (scale === "gpa_10" && value > 10.0) {
        ctx.addIssue({
          code: "custom",
          path: ["academicScore", "value"],
          message: "GPA on a 10.0 scale cannot exceed 10.0.",
        });
      }
    }
  });

export type StudentProfile = z.infer<typeof studentProfileSchema>;
export type StudentProfileInput = z.input<typeof studentProfileSchema>;

/** Decode the existing knowledge representation without converting missing
 * numeric data to zero or inventing a profile. */
export function parseSavedStudentProfile(raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return studentProfileSchema.safeParse(raw);
  const normalized = Object.fromEntries(Object.entries(raw).map(([key, value]) =>
    [key, value === "unknown" || value === "not_provided" ? null : value]));
  return studentProfileSchema.safeParse(normalized);
}

/**
 * Clearly labelled fictional demonstration profile.
 * This is synthetic demonstration data and does not represent a real person.
 */
export const SAMPLE_DEMO_STUDENT_PROFILE: StudentProfile =
  studentProfileSchema.parse({
    country: "India",
    stateOrRegion: "Gujarat",
    educationLevel: "higher_secondary",
    academicYearOrClass: "Class 11",
    streamOrMajor: "Science",
    intendedFieldOfStudy: "Science / Engineering",
    academicScore: {
      value: 90,
      scale: "percentage",
      rawLabel: "90%",
    },
    citizenshipOrResidency: "India",
    studyDestination: "India",
    scholarshipScope: "domestic",
    scholarshipTypes: ["merit", "educational_support"],
    householdIncome: null,
    isSyntheticDemo: true,
    demoLabel: "Synthetic Demonstration Profile (Not a Real Student)",
  });

const LEVEL_LABELS: Record<EducationLevel, string> = {
  middle_school: "Middle School",
  high_school: "High School",
  higher_secondary: "Higher Secondary",
  undergraduate: "Undergraduate",
  postgraduate: "Postgraduate",
  doctoral: "Doctoral",
  diploma: "Diploma",
  vocational: "Vocational",
  other: "Student",
};

/**
 * Produces non-identifying public search terms derived from a student profile.
 * Financial details, sensitive personal information, and optional unknown fields
 * are never emitted into external search queries.
 */
export function buildPrivacySafeSearchKeywords(
  profile: StudentProfile
): string[] {
  const keywords: string[] = [];
  keywords.push(profile.country);
  if (profile.stateOrRegion) {
    keywords.push(profile.stateOrRegion);
  }
  keywords.push(LEVEL_LABELS[profile.educationLevel]);
  if (profile.academicYearOrClass) {
    keywords.push(profile.academicYearOrClass);
  }
  if (profile.streamOrMajor) {
    keywords.push(profile.streamOrMajor);
  }
  if (
    profile.scholarshipTypes &&
    profile.scholarshipTypes.includes("merit")
  ) {
    keywords.push("merit scholarship");
  } else {
    keywords.push("scholarship");
  }
  return keywords;
}

/**
 * Formats a clean student profile knowledge object where missing optional fields
 * are explicitly represented as "unknown" or "not_provided" so the LLM never guesses.
 */
export function formatStudentProfileKnowledge(
  profile: StudentProfile
): Record<string, unknown> {
  return {
    isSyntheticDemo: profile.isSyntheticDemo,
    demoLabel: profile.demoLabel ?? null,
    country: profile.country,
    stateOrRegion: profile.stateOrRegion ?? "unknown",
    educationLevel: profile.educationLevel,
    academicYearOrClass: profile.academicYearOrClass ?? "unknown",
    streamOrMajor: profile.streamOrMajor ?? "unknown",
    intendedFieldOfStudy: profile.intendedFieldOfStudy ?? "unknown",
    academicScore: profile.academicScore ?? "unknown",
    citizenshipOrResidency: profile.citizenshipOrResidency ?? "unknown",
    studyDestination: profile.studyDestination ?? "unknown",
    scholarshipScope: profile.scholarshipScope ?? "unknown",
    scholarshipTypes: profile.scholarshipTypes ?? [],
    householdIncome: profile.householdIncome ?? "not_provided",
  };
}
