import { PageContainer } from "@/components/layout/page-container";
import { ScholarshipTemplateSetup } from "@/components/templates/scholarship-template-setup";
import { getAgentTemplate } from "@/templates/registry";
import {
  SCHOLARSHIP_DISCOVERY_TEMPLATE_ID,
  resolveConfiguredGeminiModelId,
} from "@/templates/scholarship-discovery/template";

export default function ScholarshipTemplateSetupPage() {
  const template = getAgentTemplate(SCHOLARSHIP_DISCOVERY_TEMPLATE_ID);

  return (
    <PageContainer>
      <ScholarshipTemplateSetup
        template={{
          id: template.id,
          name: template.name,
          description: template.description,
          defaultModelId: resolveConfiguredGeminiModelId(),
          enabledTools: [...template.enabledTools],
          enabledSkills: [...template.enabledSkills],
        }}
      />
    </PageContainer>
  );
}
