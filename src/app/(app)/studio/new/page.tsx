import { Suspense } from "react";
import StudioLoading from "@/app/(app)/studio/new/loading";
import { PageContainer } from "@/components/layout/page-container";
import { AgentStudio } from "@/components/studio/agent-studio";
import { loadStudioCatalog } from "@/lib/agents/studio-data";

export default function NewAgentStudioPage() {
  const catalog = loadStudioCatalog();

  return (
    <PageContainer fullWidth>
      <Suspense fallback={<StudioLoading />}>
        <AgentStudio mode="create" catalog={catalog} />
      </Suspense>
    </PageContainer>
  );
}
