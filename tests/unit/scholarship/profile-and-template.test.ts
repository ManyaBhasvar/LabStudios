import { describe, expect, it } from "vitest";
import {
  SAMPLE_DEMO_STUDENT_PROFILE,
  buildPrivacySafeSearchKeywords,
  formatStudentProfileKnowledge,
  studentProfileSchema,
} from "@/templates/scholarship-discovery/profile-schema";
import {
  SCHOLARSHIP_DISCOVERY_TEMPLATE,
  SCHOLARSHIP_DISCOVERY_TEMPLATE_ID,
} from "@/templates/scholarship-discovery/template";
import {
  getAgentTemplate,
  hasAgentTemplate,
  listAgentTemplates,
} from "@/templates/registry";

describe("Student Profile Schema & Privacy Rules", () => {
  it("validates the clearly labelled synthetic demo student profile with missing income", () => {
    expect(SAMPLE_DEMO_STUDENT_PROFILE.isSyntheticDemo).toBe(true);
    expect(SAMPLE_DEMO_STUDENT_PROFILE.country).toBe("India");
    expect(SAMPLE_DEMO_STUDENT_PROFILE.stateOrRegion).toBe("Gujarat");
    expect(SAMPLE_DEMO_STUDENT_PROFILE.educationLevel).toBe("higher_secondary");
    expect(SAMPLE_DEMO_STUDENT_PROFILE.academicYearOrClass).toBe("Class 11");
    expect(SAMPLE_DEMO_STUDENT_PROFILE.streamOrMajor).toBe("Science");
    expect(SAMPLE_DEMO_STUDENT_PROFILE.academicScore?.value).toBe(90);
    expect(SAMPLE_DEMO_STUDENT_PROFILE.householdIncome).toBeNull();

    const knowledge = formatStudentProfileKnowledge(SAMPLE_DEMO_STUDENT_PROFILE);
    expect(knowledge.householdIncome).toBe("not_provided");
    expect(knowledge.isSyntheticDemo).toBe(true);
  });

  it("rejects prohibited PII fields such as full name, address, or government ID", () => {
    const withPii = {
      country: "India",
      educationLevel: "higher_secondary",
      fullName: "Jane RealStudent",
      aadhaar: "1234-5678-9012",
    };

    const parsed = studentProfileSchema.safeParse(withPii);
    expect(parsed.success).toBe(false);
  });

  it("preserves missing optional fields honestly without inventing values", () => {
    const minimal = studentProfileSchema.parse({
      country: "India",
      educationLevel: "undergraduate",
    });

    const knowledge = formatStudentProfileKnowledge(minimal);
    expect(knowledge.stateOrRegion).toBe("unknown");
    expect(knowledge.academicScore).toBe("unknown");
    expect(knowledge.householdIncome).toBe("not_provided");
    expect(knowledge.citizenshipOrResidency).toBe("unknown");
  });

  it("never leaks private financial figures into external search keywords", () => {
    const profileWithIncome = studentProfileSchema.parse({
      country: "India",
      stateOrRegion: "Gujarat",
      educationLevel: "higher_secondary",
      academicYearOrClass: "Class 11",
      streamOrMajor: "Science",
      householdIncome: { amount: 185000, currency: "INR", period: "annual" },
      scholarshipTypes: ["merit", "need_based"],
    });

    const keywords = buildPrivacySafeSearchKeywords(profileWithIncome).join(" ");
    expect(keywords).not.toContain("185000");
    expect(keywords).not.toContain("INR");
    expect(keywords).toContain("Gujarat");
    expect(keywords).toContain("Science");
  });

  it("rejects out-of-range GPA scores", () => {
    const invalidGpa = studentProfileSchema.safeParse({
      country: "India",
      educationLevel: "undergraduate",
      academicScore: { value: 4.8, scale: "gpa_4" },
    });
    expect(invalidGpa.success).toBe(false);
  });
});

describe("Scholarship Discovery Template & Registry", () => {
  it("registers scholarship-discovery template cleanly without enabling destructive tools", () => {
    expect(hasAgentTemplate(SCHOLARSHIP_DISCOVERY_TEMPLATE_ID)).toBe(true);
    expect(listAgentTemplates().length).toBeGreaterThanOrEqual(1);

    const tpl = getAgentTemplate(SCHOLARSHIP_DISCOVERY_TEMPLATE_ID);
    expect(tpl.id).toBe(SCHOLARSHIP_DISCOVERY_TEMPLATE_ID);
    expect(tpl.enabledTools).toEqual([
      "read_knowledge",
      "web_search",
      "read_webpage",
      "generate_spreadsheet",
    ]);
    expect(tpl.enabledTools).not.toContain("delete_artifact");
    expect(tpl.allowDestructiveActions).toBe(false);
    expect(tpl.outputFormat.type).toBe("spreadsheet");
  });

  it("rejects unknown template identifiers", () => {
    expect(() => getAgentTemplate("nonexistent-template")).toThrow(/Unknown agent template/i);
  });

  it("builds a valid owner-scoped CreateAgentInput snapshot from different student profiles", () => {
    const customInput = SCHOLARSHIP_DISCOVERY_TEMPLATE.buildCreateAgentInput({
      studentProfile: {
        country: "Canada",
        educationLevel: "postgraduate",
        streamOrMajor: "Computer Science",
        academicScore: { value: 3.8, scale: "gpa_4" },
      },
      modelId: "gemini-3.5-flash-lite",
    });

    expect(customInput.template_id).toBe("scholarship-discovery");
    expect(customInput.output_format).toEqual({ type: "spreadsheet" });
    const kc = customInput.knowledge_context as {
      studentProfile: Record<string, unknown>;
    };
    expect(kc.studentProfile.country).toBe("Canada");
    expect(kc.studentProfile.educationLevel).toBe("postgraduate");
  });
});
