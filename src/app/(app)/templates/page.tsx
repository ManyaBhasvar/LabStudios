import { Suspense } from "react";
import TemplatesLoading from "@/app/(app)/templates/loading";
import { PageContainer } from "@/components/layout/page-container";
import { MotionStaggerGroup } from "@/components/shared/motion-scope";
import { PageHeading } from "@/components/shared/page-heading";
import { TemplateCard } from "@/components/templates/template-card";
import { listAgentTemplates } from "@/templates/registry";

function TemplatesContent() {
  const templates = listAgentTemplates();

  return (
    <PageContainer>
      <PageHeading
        title="Templates"
        description="Registered agent blueprints backed by verified tools, bounded execution policies, and evidence checking."
      />

      <MotionStaggerGroup className="overflow-hidden rounded-lg border border-border bg-card divide-y divide-border">
        {templates.map((template) => (
          <TemplateCard key={template.id} template={template} />
        ))}
      </MotionStaggerGroup>
    </PageContainer>
  );
}

export default function TemplatesPage() {
  return (
    <Suspense fallback={<TemplatesLoading />}>
      <TemplatesContent />
    </Suspense>
  );
}
