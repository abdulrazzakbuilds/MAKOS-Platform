'use client';

// enterprise/api.ts - typed client for the Enterprise Demo API surface.

export interface Persona {
  demoCode: string;
  displayName: string;
  title: string;
  role: string;
  departmentCode: string;
  capabilities: string[];
  delegationBand: number;
  avatarHue: number;
}

export interface Department {
  code: string;
  name: string;
  description: string;
  mission: string;
}

export interface ChannelInfo {
  name: string;
  channelType: string;
  description: string;
  messageCount: number;
  departmentCode: string | null;
}

export interface DemoPick {
  kind: 'R3' | 'R1' | 'clean';
  caseId: string;
  vendor: string;
  company: string;
  amount: number | null;
  reason: string;
  detail: { firstIr?: string; firstGr?: string; irCum?: number; grCum?: number; category: string; events: number };
}

export interface ManifestInfo {
  name: string;
  publisher: string;
  doi: string;
  licence: string;
  sourceUrl: string;
  fileSha256: string;
  downloadedAt: string;
  importVersion: string;
  sourceReported: Record<string, number>;
  loaded: Record<string, unknown>;
  notes: string;
}

export interface StateResponse {
  ok: boolean;
  boot: { booted: boolean; dataReady: boolean; dataReadyMessage?: string };
  tenant: { key: string; name: string; subtitle: string; tagline: string };
  departments: Department[];
  personas: Persona[];
  channels: ChannelInfo[];
  demoPicks: DemoPick[];
  manifest: ManifestInfo | null;
  counts: { cases: number; openTasks: number; messages: number; approvalsPending: number; actions: number; cclEntries: number; audit: number; items: number; events: number };
  /** v0.19 - the company's open cases, so an approver can walk straight in. */
  caseList: Array<{ caseCode: string; title: string; status: string; severity: string; ownerCode: string; updatedAt: string }>;
  deptWorkload: { code: string; name: string; openTasks: number }[];
}

export interface ExplorerItem {
  id: string;
  caseId: string;
  docCode: string;
  itemCategory: string;
  spendParent: string;
  spendChild: string;
  vendorCode: string;
  companyCode: string;
  amount: number;
  isDemoStar: boolean;
  analysis: Record<string, unknown>;
  flags?: Record<string, string>;
  overlays?: unknown[];
}

export interface ExplorerResponse {
  ok: boolean;
  items: ExplorerItem[];
  total: number;
  page: number;
  perPage: number;
  categoryCounts: { category: string; count: number }[];
  vendorCount: number;
  manifest: { importVersion: string; sha: string; downloadedAt: string } | null;
}

export interface BpiEventDto {
  id: string;
  caseId: string;
  seq: number;
  activity: string;
  eventTime: string;
  actorCode: string;
  actorKind: string;
  cumNet: number | null;
  originType: string;
}

export interface RuleResultDto {
  ruleId: string;
  ruleVersion: string;
  status: string;
  severity: string;
  factsUsed: string[];
  evidenceRefs: string[];
  proofId: string;
  proof: ProofNodeDto[];
  explanation: string;
  limitations: string[];
}

export interface ProofNodeDto {
  nodeType: 'fact' | 'expression' | 'conclusion' | 'missing';
  label: string;
  expression?: string;
  value?: string | number | boolean | null;
  factRef?: string;
  evidenceRef?: string;
  ruleRef?: string;
}

export interface CclCheckDto {
  subtask: string;
  verdict: string;
  changedDependencies: string[];
  currentManifest: Record<string, string | number>;
  storedManifest?: Record<string, string | number>;
  reuseCount?: number;
  reusedResultRef?: string;
}

export interface RunStepDto {
  key: string;
  agent: string;
  title: string;
  status: 'REUSED' | 'OK' | 'FAILED';
  latencyMs: number;
  detail: Record<string, unknown>;
}

export interface AuditRunResultDto {
  runId: string;
  caseCode: string;
  sourceCaseId: string;
  status: string;
  reusedFromRun: string | null;
  latencyMs: number;
  steps: RunStepDto[];
  ccl: CclCheckDto[];
  rules: RuleResultDto[];
  severity: string;
  assessment: { headline: string; body: string[]; evidenceCount: number; policyProfile: string; jurisdictionNote: string; statusLabel: string };
  facts: Record<string, unknown> | null;
  originLedger: Record<string, string>;
}

export interface TaskDto {
  id: string;
  caseCode: string;
  stepKey: string;
  title: string;
  description: string;
  requesterCode: string;
  requestDeptCode: string;
  targetDeptCode: string;
  assigneeCode: string | null;
  status: string;
  priority: string;
  dueAt: string | null;
  acceptanceCriteria: string;
  completionNote: string;
  evidence: unknown[];
  history?: { id: string; eventType: string; actorCode: string; createdAt: string }[];
}

export interface MessageDto {
  id: string;
  senderType: string;
  senderCode: string | null;
  senderName: string;
  messageType: string;
  body: string;
  createdAt: string;
  meta: Record<string, unknown>;
}

export interface ApprovalDto {
  id: string;
  caseCode: string;
  proposerCode: string;
  status: string;
  reason: string;
  evidenceRefs: string[];
  amountBand: number;
  decisionNote: string;
  decidedBy: string | null;
  createdAt: string;
  delegationCheck: Record<string, unknown>;
}

export interface ActionDto {
  id: string;
  idempotencyKey: string;
  caseCode: string;
  status: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  verification: Record<string, unknown>;
  createdAt: string;
}

export interface CaseBundle {
  ok: boolean;
  case: {
    caseCode: string; title: string; status: string; severity: string; sourceCaseId: string;
    ownerCode: string; departmentCode: string; summaryText: string; openedAt: string; updatedAt: string;
    sandbox: Record<string, unknown>;
  };
  item: ExplorerItem | null;
  events: BpiEventDto[];
  overlays: { id: string; overlayType: string; scenarioVersion: number; payloadJson: string; createdAt: string }[];
  rules: RuleResultDto[];
  tasks: TaskDto[];
  channel: { name: string } | null;
  messages: MessageDto[];
  runs: { id: string; requestText: string; requestKind: string; status: string; actorCode: string; latencyMs: number; startedAt: string; reusedFromRun: string | null; steps: RunStepDto[]; ccl: CclCheckDto[]; engineVersion: string }[];
  approvals: ApprovalDto[];
  actions: ActionDto[];
  ccl: { subtaskKey: string; status: string; reuseCount: number; dependencies: Record<string, unknown>; invalidatedAt: string | null }[];
  audit: { seq: number; eventType: string; actorType: string; actorCode: string; payloadJson: string; hash: string; prevHash: string; createdAt: string; originType: string }[];
}

export interface TraceResponse {
  ok: boolean;
  runs: { id: string; caseCode: string; requestText: string; requestKind: string; status: string; actorCode: string; latencyMs: number; startedAt: string; reusedFromRun: string | null; engineVersion: string; steps: RunStepDto[]; ccl: CclCheckDto[]; result: Record<string, unknown> }[];
  ccl: { id: string; subtaskKey: string; status: string; reuseCount: number; dependencies: Record<string, unknown>; requestKey: string; createdAt: string }[];
  chain: { ok: boolean; length: number; root: string; firstBad: number[]; checkedAt: string };
  audit: { seq: number; eventType: string; actorType: string; actorCode: string; payload: Record<string, unknown>; hash: string; prevHash: string; createdAt: string; originType: string }[];
  tasks: TaskDto[];
  approvals: ApprovalDto[];
}

export interface PolicyResponse {
  ok: boolean;
  documents: { id: string; profile: string; title: string; edition: string; jurisdiction: string; publicationDate: string; effectiveFrom: string; sourceUrl: string; caveat: string; originType: string }[];
  clauses: { id: string; documentEdition: string; clauseCode: string; heading: string; text: string; pageNo: number; sectionPath: string; originType: string }[];
  ruleCatalog: { id: string; title: string; check: string; clause: string; severityOnFire: string; notes: string }[];
}

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, cache: 'no-store', headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } });
  return (await res.json()) as T;
}

export const entApi = {
  state: () => jsonFetch<StateResponse>('/api/makos/enterprise/state'),
  explorer: (params: Record<string, string>) => jsonFetch<ExplorerResponse>(`/api/makos/enterprise/explorer?${new URLSearchParams(params)}`),
  case: (code: string) => jsonFetch<CaseBundle>(`/api/makos/enterprise/case?code=${encodeURIComponent(code)}`),
  trace: (caseCode?: string) => jsonFetch<TraceResponse>(`/api/makos/enterprise/trace${caseCode ? `?caseCode=${encodeURIComponent(caseCode)}` : ''}`),
  policy: () => jsonFetch<PolicyResponse>('/api/makos/enterprise/policy'),
  channel: (name: string, actorCode: string) => jsonFetch<{ ok: boolean; channel: { name: string; channelType: string; description: string }; members: string[]; messages: MessageDto[] }>(`/api/makos/enterprise/work?channel=${encodeURIComponent(name)}&actorCode=${encodeURIComponent(actorCode)}`),
  run: (body: { actorCode: string; sourceCaseId: string; kind?: string; note?: string }) =>
    jsonFetch<{ ok: boolean; result?: AuditRunResultDto; error?: { code: string; message: string } }>('/api/makos/enterprise/run', { method: 'POST', body: JSON.stringify(body) }),
  work: (body: Record<string, unknown>) =>
    jsonFetch<{ ok: boolean; error?: { code: string; message: string } } & Record<string, unknown>>('/api/makos/enterprise/work', { method: 'POST', body: JSON.stringify(body) }),
};
