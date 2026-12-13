import type {
  ApprovalDecisionResponseDto,
  WorkspaceApprovalRecordDto,
} from "@/lib/approvals/schemas";
import type { RunHistoryPageData } from "@/lib/runs/history-read-model";
import type {
  AdvanceWorkspaceRunResult,
  WorkspaceEventDto,
  WorkspaceRunDetail,
  WorkspaceRunSummary,
} from "@/lib/runs/schemas";
import type { RunStatus } from "@/types/run";

export class RunApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fieldErrors?: Record<string, string[]>;

  constructor(
    message: string,
    status: number,
    code = "API_ERROR",
    fieldErrors?: Record<string, string[]>
  ) {
    super(message);
    this.name = "RunApiClientError";
    this.status = status;
    this.code = code;
    this.fieldErrors = fieldErrors;
  }
}

export const TERMINAL_RUN_STATUSES: ReadonlySet<RunStatus> = new Set([
  "completed",
  "partially_completed",
  "stopped",
  "failed",
]);

export const WAITING_RUN_STATUSES: ReadonlySet<RunStatus> = new Set([
  "paused",
  "awaiting_input",
  "awaiting_approval",
]);

export function isRunTerminalStatus(status: RunStatus): boolean {
  return TERMINAL_RUN_STATUSES.has(status);
}

export function isRunWaitingStatus(status: RunStatus): boolean {
  return WAITING_RUN_STATUSES.has(status);
}

export function isRunAdvanceableStatus(status: RunStatus): boolean {
  return status === "pending" || status === "running";
}

export function isPermanentRunErrorStatus(status: number): boolean {
  return (
    status === 400 ||
    status === 401 ||
    status === 403 ||
    status === 404 ||
    status === 413 ||
    status === 429
  );
}

export function computeBoundedRetryDelayMs(
  retryCount: number,
  serverRetryAfterMs?: number
): number {
  if (
    typeof serverRetryAfterMs === "number" &&
    Number.isFinite(serverRetryAfterMs) &&
    serverRetryAfterMs > 0
  ) {
    return Math.min(Math.max(serverRetryAfterMs, 500), 10_000);
  }
  const base = 1200 * Math.pow(1.75, Math.max(0, retryCount - 1));
  return Math.min(Math.round(base), 8000);
}

export function mergeIncrementalEvents(
  existing: readonly WorkspaceEventDto[],
  incoming: readonly WorkspaceEventDto[]
): WorkspaceEventDto[] {
  if (incoming.length === 0) {
    return [...existing];
  }
  const map = new Map<number, WorkspaceEventDto>();
  for (const evt of existing) {
    map.set(evt.sequence, evt);
  }
  for (const evt of incoming) {
    map.set(evt.sequence, evt);
  }
  return Array.from(map.values()).sort((a, b) => a.sequence - b.sequence);
}

export function runDetailToSummary(
  detail: WorkspaceRunDetail
): WorkspaceRunSummary {
  return {
    id: detail.id,
    agentId: detail.agentId,
    objective: detail.objective,
    status: detail.status,
    currentStage: detail.currentStage,
    totalSteps: detail.resources.usage.stepsExecuted,
    harnessConfigVersion: detail.runtimeHarnessConfig?.version ?? 1,
    createdAt: detail.createdAt,
    updatedAt: detail.updatedAt,
  };
}

async function requestRunJson<T>(
  url: string,
  init: RequestInit = {}
): Promise<T> {
  const response = await fetch(url, {
    ...init,
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });

  const payload = (await response.json().catch(() => null)) as
    | ({
        error?: string;
        code?: string;
        fieldErrors?: Record<string, string[]>;
      } & Record<string, unknown>)
    | null;

  if (!response.ok) {
    throw new RunApiClientError(
      payload?.error ?? `Request failed with status ${response.status}.`,
      response.status,
      payload?.code ?? "HTTP_ERROR",
      payload?.fieldErrors
    );
  }

  return payload as T;
}

export async function listRunsForAgent(
  agentId: string,
  signal?: AbortSignal
): Promise<WorkspaceRunSummary[]> {
  const res = await requestRunJson<{ runs: WorkspaceRunSummary[] }>(
    `/api/runs?agentId=${encodeURIComponent(agentId)}`,
    { method: "GET", signal }
  );
  return res.runs;
}

export async function fetchRunDetail(
  runId: string,
  signal?: AbortSignal
): Promise<WorkspaceRunDetail> {
  const res = await requestRunJson<{ run: WorkspaceRunDetail }>(
    `/api/runs/${encodeURIComponent(runId)}`,
    { method: "GET", signal }
  );
  return res.run;
}

export async function fetchRunEventsAfter(
  runId: string,
  afterSequence?: number,
  signal?: AbortSignal
): Promise<WorkspaceEventDto[]> {
  const qs =
    typeof afterSequence === "number" && afterSequence >= 0
      ? `?afterSequence=${afterSequence}`
      : "";
  const res = await requestRunJson<{ events: WorkspaceEventDto[] }>(
    `/api/runs/${encodeURIComponent(runId)}/events${qs}`,
    { method: "GET", signal }
  );
  return res.events;
}

export async function createRunRequest(
  payload: {
    agentId: string;
    objective: string;
    clientSubmissionId?: string;
  },
  signal?: AbortSignal
): Promise<{ deduplicated: boolean; run: WorkspaceRunDetail }> {
  return requestRunJson<{ deduplicated: boolean; run: WorkspaceRunDetail }>(
    "/api/runs",
    {
      method: "POST",
      body: JSON.stringify(payload),
      signal,
    }
  );
}

export async function advanceRunRequest(
  runId: string,
  signal?: AbortSignal
): Promise<AdvanceWorkspaceRunResult> {
  return requestRunJson<AdvanceWorkspaceRunResult>(
    `/api/runs/${encodeURIComponent(runId)}/advance`,
    {
      method: "POST",
      body: JSON.stringify({}),
      signal,
    }
  );
}

export async function pauseRunRequest(
  runId: string,
  signal?: AbortSignal
): Promise<WorkspaceRunDetail> {
  const res = await requestRunJson<{ run: WorkspaceRunDetail }>(
    `/api/runs/${encodeURIComponent(runId)}/pause`,
    {
      method: "POST",
      body: JSON.stringify({}),
      signal,
    }
  );
  return res.run;
}

export async function resumeRunRequest(
  runId: string,
  signal?: AbortSignal
): Promise<AdvanceWorkspaceRunResult> {
  return requestRunJson<AdvanceWorkspaceRunResult>(
    `/api/runs/${encodeURIComponent(runId)}/resume`,
    {
      method: "POST",
      body: JSON.stringify({}),
      signal,
    }
  );
}

export async function stopRunRequest(
  runId: string,
  signal?: AbortSignal
): Promise<WorkspaceRunDetail> {
  const res = await requestRunJson<{ run: WorkspaceRunDetail }>(
    `/api/runs/${encodeURIComponent(runId)}/stop`,
    {
      method: "POST",
      body: JSON.stringify({}),
      signal,
    }
  );
  return res.run;
}

export async function submitRunInputRequest(
  runId: string,
  answer: string,
  signal?: AbortSignal
): Promise<WorkspaceRunDetail> {
  const res = await requestRunJson<{ run: WorkspaceRunDetail }>(
    `/api/runs/${encodeURIComponent(runId)}/input`,
    {
      method: "POST",
      body: JSON.stringify({ answer }),
      signal,
    }
  );
  return res.run;
}

export async function fetchRunApprovalsRequest(
  runId: string,
  signal?: AbortSignal
): Promise<WorkspaceApprovalRecordDto[]> {
  const res = await requestRunJson<{ approvals: WorkspaceApprovalRecordDto[] }>(
    `/api/runs/${encodeURIComponent(runId)}/approvals`,
    {
      method: "GET",
      signal,
    }
  );
  return res.approvals;
}

export async function submitApprovalDecisionRequest(params: {
  runId: string;
  approvalId: string;
  decision: "approved" | "rejected";
  reason?: string;
  signal?: AbortSignal;
}): Promise<ApprovalDecisionResponseDto & { run: WorkspaceRunDetail }> {
  return requestRunJson<ApprovalDecisionResponseDto & { run: WorkspaceRunDetail }>(
    `/api/runs/${encodeURIComponent(params.runId)}/approvals/${encodeURIComponent(params.approvalId)}/decision`,
    {
      method: "POST",
      body: JSON.stringify({
        decision: params.decision,
        ...(params.reason && params.reason.trim().length > 0
          ? { reason: params.reason.trim() }
          : {}),
      }),
      signal: params.signal,
    }
  );
}

export async function fetchRunHistoryPageRequest(params: {
  agentId?: string;
  status?: RunStatus | "all";
  search?: string;
  limit?: number;
  offset?: number;
  signal?: AbortSignal;
}): Promise<RunHistoryPageData> {
  const query = new URLSearchParams({ view: "history" });
  if (params.agentId && params.agentId !== "all") {
    query.set("agentId", params.agentId);
  }
  if (params.status && params.status !== "all") {
    query.set("status", params.status);
  }
  if (params.search && params.search.trim().length > 0) {
    query.set("search", params.search.trim());
  }
  if (typeof params.limit === "number") {
    query.set("limit", String(params.limit));
  }
  if (typeof params.offset === "number") {
    query.set("offset", String(params.offset));
  }
  return requestRunJson<RunHistoryPageData>(`/api/runs?${query.toString()}`, {
    method: "GET",
    signal: params.signal,
  });
}
