"use client";

import { useState } from "react";
import { ShieldCheck, SlidersHorizontal } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  EDUCATION_LEVELS,
  SAMPLE_DEMO_STUDENT_PROFILE,
  SCHOLARSHIP_TYPES,
  SCORE_SCALES,
  type EducationLevel,
  type ScholarshipTypePreference,
  type ScoreScale,
  type StudentProfile,
} from "@/templates/scholarship-discovery/profile-schema";
import { cn } from "@/lib/utils";

export interface ScholarshipProfileDraft {
  country: string;
  stateOrRegion: string;
  educationLevel: EducationLevel;
  academicYearOrClass: string;
  streamOrMajor: string;
  intendedFieldOfStudy: string;
  scoreProvided: boolean;
  scoreValue: string;
  scoreScale: ScoreScale;
  scoreRawLabel: string;
  citizenshipOrResidency: string;
  studyDestination: string;
  scholarshipScope: "not_specified" | "domestic" | "international" | "both";
  scholarshipTypes: ScholarshipTypePreference[];
  incomeProvided: boolean;
  incomeAmount: string;
  incomeCurrency: string;
  incomePeriod: "annual" | "monthly";
  isSyntheticDemo: boolean;
  demoLabel?: string;
}

export const EDUCATION_LEVEL_LABELS: Record<EducationLevel, string> = {
  middle_school: "Middle School",
  high_school: "High School (9th–10th)",
  higher_secondary: "Higher Secondary (11th–12th)",
  undergraduate: "Undergraduate (Bachelor's)",
  postgraduate: "Postgraduate (Master's)",
  doctoral: "Doctoral (PhD)",
  diploma: "Diploma",
  vocational: "Vocational / Technical",
  other: "Other",
};

const SCORE_SCALE_LABELS: Record<ScoreScale, string> = {
  percentage: "Percentage (%)",
  gpa_4: "GPA (4.0 scale)",
  gpa_10: "GPA / CGPA (10.0 scale)",
  letter: "Letter grade",
  other: "Other scale",
};

const SCOPE_LABELS: Record<ScholarshipProfileDraft["scholarshipScope"], string> = {
  not_specified: "Not specified",
  domestic: "Domestic only",
  international: "International only",
  both: "Both domestic & international",
};

const SCHOLARSHIP_TYPE_LABELS: Record<ScholarshipTypePreference, string> = {
  merit: "Merit-based",
  need_based: "Need-based",
  educational_support: "Educational Support",
  stem: "STEM",
  minority: "Minority / Underrepresented",
  women: "Women in Study",
  research: "Research",
  other: "Other",
};

export function createEmptyProfileDraft(): ScholarshipProfileDraft {
  return {
    country: "",
    stateOrRegion: "",
    educationLevel: "undergraduate",
    academicYearOrClass: "",
    streamOrMajor: "",
    intendedFieldOfStudy: "",
    scoreProvided: false,
    scoreValue: "",
    scoreScale: "percentage",
    scoreRawLabel: "",
    citizenshipOrResidency: "",
    studyDestination: "",
    scholarshipScope: "not_specified",
    scholarshipTypes: [],
    incomeProvided: false,
    incomeAmount: "",
    incomeCurrency: "USD",
    incomePeriod: "annual",
    isSyntheticDemo: false,
  };
}

export function profileToDraft(
  profile: StudentProfile
): ScholarshipProfileDraft {
  return {
    country: profile.country,
    stateOrRegion: profile.stateOrRegion ?? "",
    educationLevel: profile.educationLevel,
    academicYearOrClass: profile.academicYearOrClass ?? "",
    streamOrMajor: profile.streamOrMajor ?? "",
    intendedFieldOfStudy: profile.intendedFieldOfStudy ?? "",
    scoreProvided: Boolean(profile.academicScore),
    scoreValue:
      profile.academicScore !== null && profile.academicScore !== undefined
        ? String(profile.academicScore.value)
        : "",
    scoreScale: profile.academicScore?.scale ?? "percentage",
    scoreRawLabel: profile.academicScore?.rawLabel ?? "",
    citizenshipOrResidency: profile.citizenshipOrResidency ?? "",
    studyDestination: profile.studyDestination ?? "",
    scholarshipScope: profile.scholarshipScope ?? "not_specified",
    scholarshipTypes: profile.scholarshipTypes ? [...profile.scholarshipTypes] : [],
    incomeProvided: Boolean(profile.householdIncome),
    incomeAmount:
      profile.householdIncome !== null && profile.householdIncome !== undefined
        ? String(profile.householdIncome.amount)
        : "",
    incomeCurrency: profile.householdIncome?.currency ?? "USD",
    incomePeriod: profile.householdIncome?.period ?? "annual",
    isSyntheticDemo: Boolean(profile.isSyntheticDemo),
    demoLabel: profile.demoLabel,
  };
}

/**
 * Serializes form state cleanly, strictly preserving missing optional fields
 * as `null` rather than substituting `0` or fabricated defaults.
 */
export function buildStudentProfilePayload(
  draft: ScholarshipProfileDraft
): { ok: true; profile: Record<string, unknown> } | { ok: false; fieldErrors: Record<string, string[]> } {
  const fieldErrors: Record<string, string[]> = {};

  const trimmedCountry = draft.country.trim();
  if (trimmedCountry.length < 2) {
    fieldErrors["studentProfile.country"] = [
      "Country is required (at least 2 characters).",
    ];
  }

  let academicScore: Record<string, unknown> | null = null;
  if (draft.scoreProvided) {
    const parsedScore = Number(draft.scoreValue);
    if (draft.scoreValue.trim() === "" || !Number.isFinite(parsedScore)) {
      fieldErrors["studentProfile.academicScore.value"] = [
        "Enter a valid numeric score or switch Academic Score to Not Provided.",
      ];
    } else {
      academicScore = {
        value: parsedScore,
        scale: draft.scoreScale,
        ...(draft.scoreRawLabel.trim()
          ? { rawLabel: draft.scoreRawLabel.trim() }
          : {}),
      };
    }
  }

  let householdIncome: Record<string, unknown> | null = null;
  if (draft.incomeProvided) {
    const parsedIncome = Number(draft.incomeAmount);
    const trimmedCurrency = draft.incomeCurrency.trim().toUpperCase();
    if (draft.incomeAmount.trim() === "" || !Number.isFinite(parsedIncome)) {
      fieldErrors["studentProfile.householdIncome.amount"] = [
        "Enter a valid numeric income amount or keep income unprovided.",
      ];
    } else if (!/^[A-Z]{3}$/.test(trimmedCurrency)) {
      fieldErrors["studentProfile.householdIncome.currency"] = [
        "Enter a 3-letter ISO currency code such as INR or USD.",
      ];
    } else {
      householdIncome = {
        amount: parsedIncome,
        currency: trimmedCurrency,
        period: draft.incomePeriod,
      };
    }
  }

  if (Object.keys(fieldErrors).length > 0) {
    return { ok: false, fieldErrors };
  }

  const profile: Record<string, unknown> = {
    country: trimmedCountry,
    stateOrRegion: draft.stateOrRegion.trim() || null,
    educationLevel: draft.educationLevel,
    academicYearOrClass: draft.academicYearOrClass.trim() || null,
    streamOrMajor: draft.streamOrMajor.trim() || null,
    intendedFieldOfStudy: draft.intendedFieldOfStudy.trim() || null,
    academicScore,
    citizenshipOrResidency: draft.citizenshipOrResidency.trim() || null,
    studyDestination: draft.studyDestination.trim() || null,
    scholarshipScope:
      draft.scholarshipScope === "not_specified"
        ? null
        : draft.scholarshipScope,
    scholarshipTypes:
      draft.scholarshipTypes.length > 0 ? [...draft.scholarshipTypes] : undefined,
    householdIncome,
    isSyntheticDemo: draft.isSyntheticDemo,
    ...(draft.demoLabel ? { demoLabel: draft.demoLabel } : {}),
  };

  return { ok: true, profile };
}

export function ScholarshipProfileForm({
  draft,
  onDraftChange,
  fieldErrors,
}: {
  draft: ScholarshipProfileDraft;
  onDraftChange: (updater: (prev: ScholarshipProfileDraft) => ScholarshipProfileDraft) => void;
  fieldErrors: Record<string, string[]>;
}) {
  const [showOptionalFinance, setShowOptionalFinance] = useState(
    draft.incomeProvided
  );

  function errFor(path: string): string | undefined {
    return fieldErrors[path]?.[0] ?? fieldErrors[path.replace("studentProfile.", "")]?.[0];
  }

  function handleLoadSample() {
    const sample = profileToDraft(SAMPLE_DEMO_STUDENT_PROFILE);
    onDraftChange(() => sample);
    setShowOptionalFinance(sample.incomeProvided);
  }

  function handleClearProfile() {
    onDraftChange(() => createEmptyProfileDraft());
    setShowOptionalFinance(false);
  }

  const countryErr = errFor("studentProfile.country");
  const scoreErr = errFor("studentProfile.academicScore.value");
  const incomeAmtErr = errFor("studentProfile.householdIncome.amount");
  const incomeCurrErr = errFor("studentProfile.householdIncome.currency");

  return (
    <div className="flex flex-col gap-5">
      <Alert className="border-border bg-card">
        <ShieldCheck className="size-4 text-primary-text" aria-hidden="true" />
        <AlertTitle>Privacy-first profile policy</AlertTitle>
        <AlertDescription className="max-w-md text-xs text-muted-foreground">
          Do not enter your full legal name, home address, Aadhaar/SSN, phone number, email, or bank account. Any optional field left unprovided remains{" "}
          <span className="font-mono text-foreground">unknown</span> and is never fabricated or coerced to zero.
        </AlertDescription>
      </Alert>

      <Card className="border border-border bg-card ring-0">
        <CardHeader className="border-b border-border pb-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-col gap-1">
              <CardTitle className="text-base font-semibold text-foreground">
                Student Profile &amp; Eligibility Criteria
              </CardTitle>
              <CardDescription className="max-w-lg text-sm text-muted-foreground">
                Structured criteria saved into your private agent instance to drive verified eligibility matching.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleLoadSample}
              >
                <SlidersHorizontal className="size-3.5 text-primary-text" aria-hidden="true" />
                <span>Load Sample Profile</span>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleClearProfile}
              >
                Clear
              </Button>
            </div>
          </div>
          {draft.isSyntheticDemo ? (
            <div className="pt-2">
              <Badge
                variant="outline"
                className="border-primary/45 bg-primary/15 text-primary-text"
              >
                Synthetic Demo Profile Loaded (Fictional Student — Household Income Left Unknown)
              </Badge>
            </div>
          ) : null}
        </CardHeader>

        <CardContent className="flex flex-col gap-6 pt-5">
          {/* Core Required Context */}
          <fieldset className="flex flex-col gap-4">
            <legend className="mb-3 text-sm font-medium text-foreground">
              Required academic &amp; location baseline
            </legend>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-2">
                <Label htmlFor="sp-country">
                  Country <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="sp-country"
                  value={draft.country}
                  placeholder="e.g. India"
                  onChange={(e) =>
                    onDraftChange((prev) => ({
                      ...prev,
                      country: e.target.value,
                    }))
                  }
                  aria-invalid={Boolean(countryErr)}
                  aria-describedby={countryErr ? "sp-country-err" : undefined}
                />
                {countryErr ? (
                  <p id="sp-country-err" role="alert" className="text-xs text-destructive">
                    {countryErr}
                  </p>
                ) : null}
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="sp-education-level">
                  Current Education Level <span className="text-destructive">*</span>
                </Label>
                <Select
                  value={draft.educationLevel}
                  onValueChange={(value) => {
                    if (value) {
                      onDraftChange((prev) => ({
                        ...prev,
                        educationLevel: value as EducationLevel,
                      }));
                    }
                  }}
                >
                  <SelectTrigger id="sp-education-level" className="w-full">
                    <SelectValue>
                      {EDUCATION_LEVEL_LABELS[draft.educationLevel]}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {EDUCATION_LEVELS.map((level) => (
                        <SelectItem key={level} value={level}>
                          {EDUCATION_LEVEL_LABELS[level]}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="sp-state">State or Region (Optional)</Label>
                <Input
                  id="sp-state"
                  value={draft.stateOrRegion}
                  placeholder="e.g. Gujarat"
                  onChange={(e) =>
                    onDraftChange((prev) => ({
                      ...prev,
                      stateOrRegion: e.target.value,
                    }))
                  }
                />
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="sp-class">Class or Academic Year (Optional)</Label>
                <Input
                  id="sp-class"
                  value={draft.academicYearOrClass}
                  placeholder="e.g. Class 11 or Year 2"
                  onChange={(e) =>
                    onDraftChange((prev) => ({
                      ...prev,
                      academicYearOrClass: e.target.value,
                    }))
                  }
                />
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="sp-stream">Academic Stream / Major (Optional)</Label>
                <Input
                  id="sp-stream"
                  value={draft.streamOrMajor}
                  placeholder="e.g. Science, Computer Engineering"
                  onChange={(e) =>
                    onDraftChange((prev) => ({
                      ...prev,
                      streamOrMajor: e.target.value,
                    }))
                  }
                />
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="sp-field">Intended Field of Study (Optional)</Label>
                <Input
                  id="sp-field"
                  value={draft.intendedFieldOfStudy}
                  placeholder="e.g. Science / Engineering"
                  onChange={(e) =>
                    onDraftChange((prev) => ({
                      ...prev,
                      intendedFieldOfStudy: e.target.value,
                    }))
                  }
                />
              </div>
            </div>
          </fieldset>

          {/* Optional Academic Score */}
          <fieldset className="flex flex-col gap-3 rounded-md bg-muted/35 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-col gap-0.5">
                <legend className="text-sm font-medium text-foreground">
                  Academic Marks / GPA (Optional)
                </legend>
                <p className="text-xs text-muted-foreground">
                  {draft.scoreProvided
                    ? "Evaluated strictly against published cutoffs."
                    : "Left unprovided — merit score eligibility will remain unknown unless cutoff-free."}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Label htmlFor="sp-score-toggle" className="text-xs text-muted-foreground">
                  {draft.scoreProvided ? "Provided" : "Not provided"}
                </Label>
                <Switch
                  id="sp-score-toggle"
                  checked={draft.scoreProvided}
                  onCheckedChange={(checked) =>
                    onDraftChange((prev) => ({
                      ...prev,
                      scoreProvided: Boolean(checked),
                    }))
                  }
                />
              </div>
            </div>

            {draft.scoreProvided ? (
              <div className="grid gap-3 pt-2 sm:grid-cols-3">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="sp-score-value">Score / GPA</Label>
                  <Input
                    id="sp-score-value"
                    type="number"
                    step="0.01"
                    min="0"
                    max="100"
                    value={draft.scoreValue}
                    placeholder="e.g. 90"
                    onChange={(e) =>
                      onDraftChange((prev) => ({
                        ...prev,
                        scoreValue: e.target.value,
                      }))
                    }
                    aria-invalid={Boolean(scoreErr)}
                  />
                  {scoreErr ? (
                    <p role="alert" className="text-xs text-destructive">
                      {scoreErr}
                    </p>
                  ) : null}
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="sp-score-scale">Scale</Label>
                  <Select
                    value={draft.scoreScale}
                    onValueChange={(value) => {
                      if (value) {
                        onDraftChange((prev) => ({
                          ...prev,
                          scoreScale: value as ScoreScale,
                        }));
                      }
                    }}
                  >
                    <SelectTrigger id="sp-score-scale" className="w-full">
                      <SelectValue>
                        {SCORE_SCALE_LABELS[draft.scoreScale]}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {SCORE_SCALES.map((scale) => (
                          <SelectItem key={scale} value={scale}>
                            {SCORE_SCALE_LABELS[scale]}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="sp-score-label">Display Label (Optional)</Label>
                  <Input
                    id="sp-score-label"
                    value={draft.scoreRawLabel}
                    placeholder="e.g. 90%"
                    onChange={(e) =>
                      onDraftChange((prev) => ({
                        ...prev,
                        scoreRawLabel: e.target.value,
                      }))
                    }
                  />
                </div>
              </div>
            ) : null}
          </fieldset>

          {/* Preferences & Destination */}
          <fieldset className="flex flex-col gap-4">
            <legend className="mb-3 text-sm font-medium text-foreground">
              Eligibility &amp; scholarship preferences
            </legend>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="flex flex-col gap-2">
                <Label htmlFor="sp-citizenship">Citizenship / Residency</Label>
                <Input
                  id="sp-citizenship"
                  value={draft.citizenshipOrResidency}
                  placeholder="Optional"
                  onChange={(e) =>
                    onDraftChange((prev) => ({
                      ...prev,
                      citizenshipOrResidency: e.target.value,
                    }))
                  }
                />
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="sp-destination">Preferred Study Destination</Label>
                <Input
                  id="sp-destination"
                  value={draft.studyDestination}
                  placeholder="Optional"
                  onChange={(e) =>
                    onDraftChange((prev) => ({
                      ...prev,
                      studyDestination: e.target.value,
                    }))
                  }
                />
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="sp-scope">Opportunity Scope</Label>
                <Select
                  value={draft.scholarshipScope}
                  onValueChange={(value) => {
                    if (value) {
                      onDraftChange((prev) => ({
                        ...prev,
                        scholarshipScope:
                          value as ScholarshipProfileDraft["scholarshipScope"],
                      }));
                    }
                  }}
                >
                  <SelectTrigger id="sp-scope" className="w-full">
                    <SelectValue>
                      {SCOPE_LABELS[draft.scholarshipScope]}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {(
                        Object.keys(
                          SCOPE_LABELS
                        ) as ScholarshipProfileDraft["scholarshipScope"][]
                      ).map((scopeKey) => (
                        <SelectItem key={scopeKey} value={scopeKey}>
                          {SCOPE_LABELS[scopeKey]}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <span className="text-xs font-medium text-foreground">
                Scholarship categories (optional)
              </span>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {SCHOLARSHIP_TYPES.map((typeId) => {
                  const checked = draft.scholarshipTypes.includes(typeId);
                  const inputId = `sp-type-${typeId}`;
                  return (
                    <label
                      key={typeId}
                      htmlFor={inputId}
                      className={cn(
                        "flex cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-xs transition-colors",
                        checked
                          ? "bg-primary/15 text-foreground ring-1 ring-primary/45"
                          : "bg-muted/35 text-muted-foreground hover:bg-muted/55 hover:text-foreground"
                      )}
                    >
                      <Checkbox
                        id={inputId}
                        checked={checked}
                        onCheckedChange={(next) =>
                          onDraftChange((prev) => ({
                            ...prev,
                            scholarshipTypes: next
                              ? prev.scholarshipTypes.includes(typeId)
                                ? prev.scholarshipTypes
                                : [...prev.scholarshipTypes, typeId]
                              : prev.scholarshipTypes.filter((t) => t !== typeId),
                          }))
                        }
                      />
                      <span>{SCHOLARSHIP_TYPE_LABELS[typeId]}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          </fieldset>

          {/* Progressive Financial Need Toggle */}
          <fieldset className="flex flex-col gap-3 rounded-md bg-muted/35 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-col gap-0.5">
                <legend className="text-sm font-medium text-foreground">
                  Voluntary Financial Context (Optional)
                </legend>
                <p className="text-xs text-muted-foreground">
                  {draft.incomeProvided
                    ? "Provided voluntarily for income-threshold verification."
                    : "Not provided — need-based income checks will report \"Needs review / Unknown\"."}
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-expanded={showOptionalFinance || draft.incomeProvided}
                onClick={() => setShowOptionalFinance((prev) => !prev)}
              >
                {showOptionalFinance || draft.incomeProvided
                  ? "Hide financial fields"
                  : "Specify optional income"}
              </Button>
            </div>

            {showOptionalFinance || draft.incomeProvided ? (
              <div className="flex flex-col gap-3 border-t border-border pt-3">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="sp-income-toggle" className="text-xs text-foreground">
                    Include household income threshold in profile
                  </Label>
                  <Switch
                    id="sp-income-toggle"
                    checked={draft.incomeProvided}
                    onCheckedChange={(checked) =>
                      onDraftChange((prev) => ({
                        ...prev,
                        incomeProvided: Boolean(checked),
                      }))
                    }
                  />
                </div>

                {draft.incomeProvided ? (
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="sp-income-amount">Income Amount</Label>
                      <Input
                        id="sp-income-amount"
                        type="number"
                        min="0"
                        value={draft.incomeAmount}
                        placeholder="e.g. 450000"
                        onChange={(e) =>
                          onDraftChange((prev) => ({
                            ...prev,
                            incomeAmount: e.target.value,
                          }))
                        }
                        aria-invalid={Boolean(incomeAmtErr)}
                      />
                      {incomeAmtErr ? (
                        <p role="alert" className="text-xs text-destructive">
                          {incomeAmtErr}
                        </p>
                      ) : null}
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="sp-income-currency">Currency (ISO)</Label>
                      <Input
                        id="sp-income-currency"
                        maxLength={3}
                        value={draft.incomeCurrency}
                        placeholder="INR / USD"
                        onChange={(e) =>
                          onDraftChange((prev) => ({
                            ...prev,
                            incomeCurrency: e.target.value.toUpperCase(),
                          }))
                        }
                        aria-invalid={Boolean(incomeCurrErr)}
                      />
                      {incomeCurrErr ? (
                        <p role="alert" className="text-xs text-destructive">
                          {incomeCurrErr}
                        </p>
                      ) : null}
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="sp-income-period">Period</Label>
                      <Select
                        value={draft.incomePeriod}
                        onValueChange={(value) => {
                          if (value === "annual" || value === "monthly") {
                            onDraftChange((prev) => ({
                              ...prev,
                              incomePeriod: value,
                            }));
                          }
                        }}
                      >
                        <SelectTrigger id="sp-income-period" className="w-full">
                          <SelectValue>
                            {draft.incomePeriod === "annual" ? "Annual" : "Monthly"}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            <SelectItem value="annual">Annual</SelectItem>
                            <SelectItem value="monthly">Monthly</SelectItem>
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </fieldset>
        </CardContent>
      </Card>
    </div>
  );
}
