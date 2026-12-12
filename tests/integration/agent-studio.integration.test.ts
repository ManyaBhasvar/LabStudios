import { describe, expect, it } from "vitest";
import {
  AgentStudioValidationError,
  createCustomAgentForSession,
  instantiateScholarshipAgentForSession,
  updateCustomAgentForSession,
} from "@/lib/agents/agent-service";
import { loadStudioCatalog } from "@/lib/agents/studio-data";
import { deleteAgentForOwner, getAgentForOwner } from "@/lib/database/agents";
import { DatabaseError } from "@/lib/database/errors";
import { createRunForOwner, getRunForOwner } from "@/lib/database/runs";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { SAMPLE_DEMO_STUDENT_PROFILE } from "@/templates/scholarship-discovery/profile-schema";

describe("Agent Studio database & service integration", () => {
  it("persists custom agents, enforces ownership isolation, prevents privileged overrides, handles optimistic concurrency, and keeps run snapshots immutable", async () => {
    const client = createServerSupabaseClient();
    const catalog = loadStudioCatalog();
    const ownerA = crypto.randomUUID();
    const ownerB = crypto.randomUUID();
    const createdAgentIds: string[] = [];

    try {
      // 1. Create custom agent for ownerA
      const customAgent = await createCustomAgentForSession(client, ownerA, {
        name: "Course Research Assistant",
        description: "Researches introductory software engineering courses.",
        instructions: "Find reputable public beginner courses and cite sources.",
        knowledgeNotes: "Prioritize open university and documented curricula.",
        modelProvider: "gemini",
        modelId: catalog.model.modelId,
        enabledTools: [
          "read_knowledge",
          "web_search",
          "read_webpage",
          "generate_report",
        ],
        enabledSkills: ["web_research"],
        outputFormat: "markdown",
        successCriteria: ["Include official course homepage links"],
      });
      createdAgentIds.push(customAgent.id);

      expect(customAgent.owner_id).toBe(ownerA);
      expect(customAgent.definition_version).toBe(1);
      expect(customAgent.permissions).toEqual({
        allowDestructiveActions: false,
      });

      // 2. OwnerB cannot read or update ownerA's agent
      const crossRead = await getAgentForOwner(client, ownerB, customAgent.id);
      expect(crossRead).toBeNull();

      await expect(
        updateCustomAgentForSession(client, ownerB, customAgent.id, {
          name: "Hijacked",
          description: "",
          instructions: "",
          knowledgeNotes: "",
          modelProvider: "gemini",
          modelId: catalog.model.modelId,
          enabledTools: ["generate_report"],
          enabledSkills: [],
          outputFormat: "markdown",
          successCriteria: [],
        })
      ).rejects.toThrowError(DatabaseError);

      // 3. Reject privileged overrides
      await expect(
        createCustomAgentForSession(client, ownerA, {
          name: "Privileged Test",
          modelId: catalog.model.modelId,
          enabledTools: ["generate_spreadsheet"],
          enabledSkills: [],
          outputFormat: "spreadsheet",
          allowDestructiveActions: true,
        })
      ).rejects.toThrowError(AgentStudioValidationError);

      // 4. Create a run snapshot, then edit agent and verify run snapshot stays v1
      const run = await createRunForOwner(client, ownerA, {
        agent_id: customAgent.id,
        user_request: "Verify snapshot immutability",
      });

      const updated = await updateCustomAgentForSession(
        client,
        ownerA,
        customAgent.id,
        {
          name: "Course Research Assistant v2",
          description: "Updated description.",
          instructions: "Updated instructions.",
          knowledgeNotes: "Updated notes.",
          modelProvider: "gemini",
          modelId: catalog.model.modelId,
          enabledTools: [
            "read_knowledge",
            "web_search",
            "generate_spreadsheet",
          ],
          enabledSkills: ["web_research", "spreadsheet_generation"],
          outputFormat: "spreadsheet",
          successCriteria: ["Output workbook with summary"],
          expectedUpdatedAt: customAgent.updated_at,
        }
      );

      expect(updated.name).toBe("Course Research Assistant v2");
      expect(updated.definition_version).toBe(2);
      expect(updated.output_format).toEqual({ type: "spreadsheet" });

      // Stale expectedUpdatedAt must trigger CONFLICT (409)
      await expect(
        updateCustomAgentForSession(client, ownerA, customAgent.id, {
          name: "Stale Overwrite",
          description: "",
          instructions: "",
          knowledgeNotes: "",
          modelProvider: "gemini",
          modelId: catalog.model.modelId,
          enabledTools: ["generate_spreadsheet"],
          enabledSkills: [],
          outputFormat: "spreadsheet",
          successCriteria: [],
          expectedUpdatedAt: customAgent.updated_at,
        })
      ).rejects.toMatchObject({ statusCode: 409 });

      const fetchedRun = await getRunForOwner(client, ownerA, run.id);
      expect(fetchedRun?.agent_definition_snapshot).toMatchObject({
        name: "Course Research Assistant",
        definition_version: 1,
      });

      // 5. Scholarship instantiation preserves student profile & null unknown fields
      const scholarshipAgent = await instantiateScholarshipAgentForSession(
        client,
        ownerA,
        {
          name: "Scholarship Discovery Agent (Class 11)",
          studentProfile: {
            ...SAMPLE_DEMO_STUDENT_PROFILE,
            householdIncome: null,
          },
        }
      );
      createdAgentIds.push(scholarshipAgent.id);

      expect(scholarshipAgent.template_id).toBe("scholarship-discovery");
      expect(scholarshipAgent.output_format).toEqual({ type: "spreadsheet" });
      expect(scholarshipAgent.enabled_tools).not.toContain("delete_artifact");
      const profileSaved = scholarshipAgent.knowledge_context
        .studentProfile as Record<string, unknown>;
      expect(profileSaved.country).toBe("India");
      expect(profileSaved.householdIncome).toBe("not_provided");
    } finally {
      for (const id of createdAgentIds) {
        await deleteAgentForOwner(client, ownerA, id).catch(() => undefined);
      }
    }
  });
});
