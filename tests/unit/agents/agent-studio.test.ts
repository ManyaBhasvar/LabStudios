import { describe, expect, it } from "vitest";
import {
  agentStudioSubmissionSchema,
  buildDefaultNewAgentState,
  extractKnowledgeNotesFromRecord,
  findUnexpectedPrivilegedFields,
  getOutputCompatibilityError,
  mapAgentRecordToStudioState,
  scholarshipTemplateSubmissionSchema,
  validateTemplateEditCompatibility,
} from "@/lib/agents/configuration-schema";
import { loadStudioCatalog } from "@/lib/agents/studio-data";
import {
  buildStudentProfilePayload,
  createEmptyProfileDraft,
  profileToDraft,
} from "@/components/templates/scholarship-profile-form";
import { SAMPLE_DEMO_STUDENT_PROFILE } from "@/templates/scholarship-discovery/profile-schema";
import { SCHOLARSHIP_DISCOVERY_TEMPLATE_ID } from "@/templates/scholarship-discovery/template";
import type { AgentRecord } from "@/types/agent";

describe("Agent Studio configuration schemas and helpers", () => {
  it("loads safe server catalog with non-destructive defaults and single verified Gemini model", () => {
    const catalog = loadStudioCatalog();
    expect(catalog.model.provider).toBe("gemini");
    expect(catalog.model.modelId.length).toBeGreaterThan(0);
    expect(new Set(catalog.tools.map((t) => t.id))).toEqual(
      new Set([
        "read_knowledge",
        "web_search",
        "read_webpage",
        "generate_spreadsheet",
        "generate_report",
        "delete_artifact",
      ])
    );
    const deleteTool = catalog.tools.find((t) => t.id === "delete_artifact");
    expect(deleteTool?.requiresApproval).toBe(true);
    expect(deleteTool?.riskLevel).toBe("destructive");

    const defaults = buildDefaultNewAgentState(catalog);
    expect(defaults.enabledTools).not.toContain("delete_artifact");
    expect(defaults.outputFormat).toBe("spreadsheet");
    expect(defaults.enabledTools).toContain("generate_spreadsheet");
  });

  it("validates custom agent submissions and enforces output/tool compatibility", () => {
    const catalog = loadStudioCatalog();
    const valid = agentStudioSubmissionSchema.safeParse({
      name: "Course Research Assistant",
      description: "Finds beginner JavaScript courses",
      instructions: "Search credible course catalogs and generate a Markdown report.",
      knowledgeNotes: "Focus on beginner-friendly JavaScript curricula.",
      modelProvider: "gemini",
      modelId: catalog.model.modelId,
      enabledTools: ["read_knowledge", "web_search", "generate_report"],
      enabledSkills: ["web_research"],
      outputFormat: "markdown",
      successCriteria: ["Include official course URLs and syllabus summary"],
    });
    expect(valid.success).toBe(true);

    const incompatible = agentStudioSubmissionSchema.safeParse({
      name: "Broken Output Agent",
      description: "",
      instructions: "",
      knowledgeNotes: "",
      modelProvider: "gemini",
      modelId: catalog.model.modelId,
      enabledTools: ["web_search"],
      enabledSkills: [],
      outputFormat: "spreadsheet",
      successCriteria: [],
    });
    expect(incompatible.success).toBe(false);
    expect(
      getOutputCompatibilityError("spreadsheet", ["web_search"])?.requiredTool
    ).toBe("generate_spreadsheet");
    expect(
      getOutputCompatibilityError("markdown", ["generate_spreadsheet"])?.requiredTool
    ).toBe("generate_report");
  });

  it("rejects privileged or unknown client fields cleanly", () => {
    const flagged = findUnexpectedPrivilegedFields({
      name: "Test",
      ownerId: "forged-owner",
      allowDestructiveActions: true,
      verificationBypass: true,
      unrestrictedResources: true,
    });
    expect(flagged).toEqual([
      "ownerId",
      "allowDestructiveActions",
      "verificationBypass",
      "unrestrictedResources",
    ]);

    const catalog = loadStudioCatalog();
    const strictParse = agentStudioSubmissionSchema.safeParse({
      name: "Test",
      modelId: catalog.model.modelId,
      enabledTools: ["generate_spreadsheet"],
      enabledSkills: [],
      outputFormat: "spreadsheet",
      allowDestructiveActions: true,
    });
    expect(strictParse.success).toBe(false);
  });

  it("protects Scholarship Discovery template invariants during edits", () => {
    const catalog = loadStudioCatalog();
    const validEdit = agentStudioSubmissionSchema.parse({
      name: "Scholarship Discovery Agent",
      description: "Custom description",
      instructions: "Updated instructions",
      knowledgeNotes: "Target STEM opportunities",
      modelId: catalog.model.modelId,
      enabledTools: [
        "read_knowledge",
        "web_search",
        "read_webpage",
        "generate_spreadsheet",
      ],
      enabledSkills: ["web_research", "eligibility_matching"],
      outputFormat: "spreadsheet",
      successCriteria: ["Custom criterion"],
    });
    expect(
      validateTemplateEditCompatibility({
        templateId: SCHOLARSHIP_DISCOVERY_TEMPLATE_ID,
        submission: validEdit,
      })
    ).toEqual([]);

    const badMarkdownSwitch = agentStudioSubmissionSchema.parse({
      ...validEdit,
      enabledTools: [
        "read_knowledge",
        "web_search",
        "read_webpage",
        "generate_spreadsheet",
        "generate_report",
      ],
      outputFormat: "markdown",
    });
    expect(
      validateTemplateEditCompatibility({
        templateId: SCHOLARSHIP_DISCOVERY_TEMPLATE_ID,
        submission: badMarkdownSwitch,
      }).length
    ).toBeGreaterThan(0);

    const badDeleteEnable = agentStudioSubmissionSchema.parse({
      ...validEdit,
      enabledTools: [...validEdit.enabledTools, "delete_artifact"],
    });
    expect(
      validateTemplateEditCompatibility({
        templateId: SCHOLARSHIP_DISCOVERY_TEMPLATE_ID,
        submission: badDeleteEnable,
      }).length
    ).toBeGreaterThan(0);
  });

  it("preserves missing optional student profile fields as null instead of coercing to zero", () => {
    const draft = createEmptyProfileDraft();
    draft.country = "India";
    draft.educationLevel = "higher_secondary";

    const serialized = buildStudentProfilePayload(draft);
    expect(serialized.ok).toBe(true);
    if (serialized.ok) {
      expect(serialized.profile.academicScore).toBeNull();
      expect(serialized.profile.householdIncome).toBeNull();
      expect(serialized.profile.scholarshipScope).toBeNull();

      const validated = scholarshipTemplateSubmissionSchema.safeParse({
        name: "My Scholarship Agent",
        studentProfile: serialized.profile,
      });
      expect(validated.success).toBe(true);
    }

    const sampleDraft = profileToDraft(SAMPLE_DEMO_STUDENT_PROFILE);
    expect(sampleDraft.isSyntheticDemo).toBe(true);
    expect(sampleDraft.incomeProvided).toBe(false);
    const samplePayload = buildStudentProfilePayload(sampleDraft);
    expect(samplePayload.ok).toBe(true);
    if (samplePayload.ok) {
      expect(samplePayload.profile.householdIncome).toBeNull();
    }
  });

  it("extracts knowledge notes and structured student profile cleanly from agent records", () => {
    const record: AgentRecord = {
      id: "11111111-1111-4111-8111-111111111111",
      owner_id: "22222222-2222-4222-8222-222222222222",
      name: "Scholarship Discovery Agent",
      description: "Desc",
      instructions: "Inst",
      knowledge_context: {
        notes: "Focus on merit awards.",
        studentProfile: {
          country: "India",
          educationLevel: "higher_secondary",
          householdIncome: null,
        },
      },
      model_config: { provider: "gemini", modelId: "gemini-3.5-flash-lite" },
      enabled_tools: ["read_knowledge", "web_search", "read_webpage", "generate_spreadsheet"],
      enabled_skills: ["web_research"],
      output_format: { type: "spreadsheet" },
      success_criteria: ["Cite official deadlines"],
      permissions: { allowDestructiveActions: false },
      resource_config: {},
      template_id: "scholarship-discovery",
      definition_version: 2,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const extracted = extractKnowledgeNotesFromRecord(record.knowledge_context);
    expect(extracted.knowledgeNotes).toBe("Focus on merit awards.");
    expect(extracted.hasStructuredStudentProfile).toBe(true);
    expect(extracted.studentProfileSummary?.householdIncome).toBeNull();

    const studioState = mapAgentRecordToStudioState(
      record,
      "gemini-3.5-flash-lite"
    );
    expect(studioState.name).toBe("Scholarship Discovery Agent");
    expect(studioState.templateId).toBe("scholarship-discovery");
    expect(studioState.definitionVersion).toBe(2);
    expect(studioState.hasStructuredStudentProfile).toBe(true);
  });
});
