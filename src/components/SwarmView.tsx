import React, { useMemo, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Clock,
  Compass,
  CreditCard,
  GitBranch,
  Loader2,
  Plane,
  AlertCircle,
} from 'lucide-react';
import type { SwarmAgentId, SwarmRun, SwarmStep } from '../types/travel.ts';
import { formatClockTime } from '../utils/format.ts';

interface SwarmViewProps {
  runs: SwarmRun[];
  selectedRunId: string | null;
  onSelectRun: (runId: string) => void;
  onPromptFeedback: (prompt: string) => void;
}

const AGENT_POSITIONS: Record<SwarmAgentId, { x: number; y: number; shortLabel: string }> = {
  orchestrator: { x: 115, y: 165, shortLabel: 'Orchestrator' },
  flight_agent: { x: 390, y: 65, shortLabel: 'Flights' },
  hotel_agent: { x: 390, y: 165, shortLabel: 'Expedia / Agoda' },
  experience_agent: { x: 390, y: 265, shortLabel: 'Experiences & Geo' },
  payment_agent: { x: 675, y: 165, shortLabel: 'Stripe & Booking' },
};

const GRAPH_EDGES: { from: SwarmAgentId; to: SwarmAgentId }[] = [
  { from: 'orchestrator', to: 'flight_agent' },
  { from: 'orchestrator', to: 'hotel_agent' },
  { from: 'orchestrator', to: 'experience_agent' },
  { from: 'hotel_agent', to: 'experience_agent' },
  { from: 'flight_agent', to: 'payment_agent' },
  { from: 'hotel_agent', to: 'payment_agent' },
  { from: 'experience_agent', to: 'payment_agent' },
];

function AgentIcon({ agentId, className }: { agentId: SwarmAgentId; className?: string }) {
  switch (agentId) {
    case 'orchestrator':
      return <GitBranch className={className} />;
    case 'flight_agent':
      return <Plane className={className} />;
    case 'hotel_agent':
      return <Building2 className={className} />;
    case 'experience_agent':
      return <Compass className={className} />;
    case 'payment_agent':
      return <CreditCard className={className} />;
  }
}

function statusLabel(status: SwarmStep['status']): string {
  switch (status) {
    case 'running':
      return 'Running';
    case 'completed':
      return 'Completed';
    case 'error':
      return 'Error';
    default:
      return 'Queued';
  }
}

function triggerLabel(trigger: SwarmRun['trigger']): string {
  switch (trigger) {
    case 'initial_plan':
      return 'Initial Itinerary';
    case 'user_feedback':
      return 'Feedback Refinement';
    case 'booking_checkout':
      return 'Checkout Sync';
    case 'webhook_settlement':
      return 'Stripe Webhook Settlement';
  }
}

export const SwarmView: React.FC<SwarmViewProps> = ({
  runs,
  selectedRunId,
  onSelectRun,
  onPromptFeedback,
}) => {
  const activeRun = useMemo(
    () => runs.find((r) => r.id === selectedRunId) || runs[0] || null,
    [runs, selectedRunId]
  );

  const [focusedAgentId, setFocusedAgentId] = useState<SwarmAgentId>('orchestrator');

  if (!activeRun) {
    return (
      <div className="p-8 text-center bg-white border border-slate-200 rounded-xl">
        <p className="text-sm text-slate-600">
          No agent swarm runs recorded yet. Send a travel request in the chat to watch the subagents collaborate.
        </p>
      </div>
    );
  }

  const stepByAgent = new Map<SwarmAgentId, SwarmStep>();
  for (const step of activeRun.steps) {
    stepByAgent.set(step.agentId, step);
  }

  const focusedStep = stepByAgent.get(focusedAgentId) || activeRun.steps[0];
  const totalDurationMs = activeRun.steps.reduce((acc, s) => acc + (s.durationMs || 0), 0);

  return (
    <div className="space-y-6">
      {/* Header & Run Switcher */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <div className="text-xs font-medium text-slate-500">
            Agent-to-User Swarm Inspector · {triggerLabel(activeRun.trigger)}
          </div>
          <h1 className="text-2xl font-semibold text-slate-900 mt-1">
            Multi-Agent Execution Graph
          </h1>
          <p className="text-sm text-slate-600 mt-1 max-w-2xl">
            Inspect how the lead orchestrator delegates flight routing, Expedia and Agoda hotel selection, geographic scheduling, and Stripe deposit settlement across specialist subagents.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <label htmlFor="swarm-run-select" className="text-xs font-medium text-slate-500 whitespace-nowrap">
            Run History
          </label>
          <select
            id="swarm-run-select"
            value={activeRun.id}
            onChange={(e) => onSelectRun(e.target.value)}
            className="px-3 py-2 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-sky-600"
          >
            {runs.map((run, idx) => (
              <option key={run.id} value={run.id}>
                #{runs.length - idx} · {triggerLabel(run.trigger)} ({formatClockTime(run.startedAt)})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Trigger Summary Bar */}
      <div className="bg-white border border-slate-200 rounded-xl px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="text-xs text-slate-500">Prompt / Trigger</div>
          <p className="text-sm font-medium text-slate-900 mt-0.5 truncate">{activeRun.userPrompt}</p>
        </div>
        <div className="flex items-center gap-5 text-xs text-slate-600 tabular-nums shrink-0">
          <div>
            <span className="text-slate-400">Status </span>
            <span
              className={
                activeRun.status === 'completed'
                  ? 'font-semibold text-emerald-700'
                  : activeRun.status === 'running'
                    ? 'font-semibold text-sky-700'
                    : 'font-semibold text-red-700'
              }
            >
              {activeRun.status === 'completed'
                ? 'Completed'
                : activeRun.status === 'running'
                  ? 'Running live'
                  : 'Attention required'}
            </span>
          </div>
          <span className="text-slate-300" aria-hidden="true">/</span>
          <div>
            <span className="text-slate-400">Agents </span>
            <span className="font-mono font-medium text-slate-900">{activeRun.steps.length}</span>
          </div>
          <span className="text-slate-300" aria-hidden="true">/</span>
          <div>
            <span className="text-slate-400">Aggregate Time </span>
            <span className="font-mono font-medium text-slate-900">
              {totalDurationMs > 0 ? `${(totalDurationMs / 1000).toFixed(2)}s` : 'In progress'}
            </span>
          </div>
        </div>
      </div>

      {/* Interactive Swarm Topology Canvas */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="text-sm font-semibold text-slate-900">Swarm Topology & Handoffs</div>
          <div className="text-xs text-slate-500">Click any agent node to inspect its tool execution</div>
        </div>

        <div className="p-4 overflow-x-auto bg-slate-50/60">
          <svg
            viewBox="0 0 800 330"
            className="w-full min-w-[660px] h-[310px]"
            role="img"
            aria-label="Multi-agent swarm execution topology"
          >
            <defs>
              <pattern id="swarm-grid" width="24" height="24" patternUnits="userSpaceOnUse">
                <path d="M 24 0 L 0 0 0 24" fill="none" stroke="#e2e8f0" strokeWidth="0.7" />
              </pattern>
            </defs>
            <rect width="800" height="330" fill="url(#swarm-grid)" rx="8" />

            {/* Handoff Edges */}
            {GRAPH_EDGES.map((edge) => {
              const fromPos = AGENT_POSITIONS[edge.from];
              const toPos = AGENT_POSITIONS[edge.to];
              const fromStep = stepByAgent.get(edge.from);
              const toStep = stepByAgent.get(edge.to);
              const isEdgeActive =
                fromStep?.status === 'completed' &&
                (toStep?.status === 'running' || toStep?.status === 'completed');
              const isEdgeRunning = toStep?.status === 'running';

              const midX = (fromPos.x + toPos.x) / 2;
              const d =
                edge.from === 'hotel_agent' && edge.to === 'experience_agent'
                  ? `M ${fromPos.x} ${fromPos.y + 34} L ${toPos.x} ${toPos.y - 34}`
                  : `M ${fromPos.x + 88} ${fromPos.y} C ${midX} ${fromPos.y}, ${midX} ${toPos.y}, ${toPos.x - 88} ${toPos.y}`;

              return (
                <g key={`${edge.from}-${edge.to}`}>
                  <path
                    d={d}
                    fill="none"
                    stroke={isEdgeRunning ? '#0284c7' : isEdgeActive ? '#64748b' : '#cbd5e1'}
                    strokeWidth={isEdgeRunning ? 2.2 : isEdgeActive ? 1.75 : 1.25}
                    strokeDasharray={isEdgeRunning ? '6 4' : undefined}
                  />
                </g>
              );
            })}

            {/* Agent Nodes */}
            {(Object.keys(AGENT_POSITIONS) as SwarmAgentId[]).map((agentId) => {
              const pos = AGENT_POSITIONS[agentId];
              const step = stepByAgent.get(agentId);
              const isSelected = focusedAgentId === agentId;
              const status = step?.status || 'idle';

              const strokeColor = isSelected
                ? '#0369a1'
                : status === 'running'
                  ? '#0284c7'
                  : status === 'completed'
                    ? '#16a34a'
                    : status === 'error'
                      ? '#dc2626'
                      : '#cbd5e1';

              return (
                <g
                  key={agentId}
                  transform={`translate(${pos.x - 88}, ${pos.y - 34})`}
                  onClick={() => setFocusedAgentId(agentId)}
                  className="cursor-pointer"
                >
                  <rect
                    width="176"
                    height="68"
                    rx="10"
                    fill="#ffffff"
                    stroke={strokeColor}
                    strokeWidth={isSelected ? 2 : 1.25}
                  />
                  <text
                    x="14"
                    y="24"
                    fontSize="12.5"
                    fontWeight="600"
                    fill="#0f172a"
                    fontFamily="Plus Jakarta Sans, sans-serif"
                  >
                    {step?.agentName || pos.shortLabel}
                  </text>
                  <text
                    x="14"
                    y="42"
                    fontSize="10.5"
                    fill="#64748b"
                    fontFamily="DM Sans, sans-serif"
                  >
                    {step?.toolUsed || 'standby'}
                  </text>
                  <text
                    x="14"
                    y="57"
                    fontSize="10"
                    fontWeight="600"
                    fill={
                      status === 'completed'
                        ? '#15803d'
                        : status === 'running'
                          ? '#0369a1'
                          : status === 'error'
                            ? '#b91c1c'
                            : '#64748b'
                    }
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {statusLabel(status)}
                    {step?.durationMs ? ` · ${step.durationMs}ms` : ''}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* Focused Agent Inspector Strip */}
        {focusedStep && (
          <div className="px-5 py-4 border-t border-slate-200 bg-white flex flex-col md:flex-row md:items-start justify-between gap-4">
            <div className="space-y-1.5 max-w-3xl">
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <AgentIcon agentId={focusedStep.agentId} className="w-3.5 h-3.5 text-slate-700" />
                <span className="font-semibold text-slate-900">{focusedStep.agentName}</span>
                <span aria-hidden="true">·</span>
                <span>{focusedStep.role}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-slate-600">{focusedStep.toolUsed}</span>
              </div>
              <div className="text-sm font-medium text-slate-900">{focusedStep.action}</div>
              <p className="text-xs text-slate-600 leading-relaxed">{focusedStep.detail}</p>
              {focusedStep.outputSummary && (
                <p className="text-xs text-slate-800 pt-1">
                  <span className="font-medium text-slate-500">Result: </span>
                  {focusedStep.outputSummary}
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={() =>
                onPromptFeedback(
                  focusedStep.agentId === 'hotel_agent'
                    ? 'Show me another Agoda boutique hotel option with breakfast included'
                    : focusedStep.agentId === 'flight_agent'
                      ? 'Find a slightly earlier departure flight option with lower fare'
                      : focusedStep.agentId === 'experience_agent'
                        ? 'Add a relaxed local dining experience to the itinerary'
                        : 'Optimize this itinerary to reduce total deposit by 15%'
                )
              }
              className="px-3.5 py-2 text-xs font-medium text-slate-700 hover:text-slate-950 bg-slate-100 hover:bg-slate-200/80 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Send feedback to {focusedStep.agentName.split(' ')[0]} Agent
            </button>
          </div>
        )}
      </div>

      {/* Full Step-by-Step Subagent Execution Log */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Subagent Execution Ledger</h2>
          <span className="text-xs text-slate-500 font-mono tabular-nums">
            Run {activeRun.id}
          </span>
        </div>

        <div className="divide-y divide-slate-100">
          {activeRun.steps.map((step) => {
            const isFocused = step.agentId === focusedAgentId;
            return (
              <button
                key={step.id}
                type="button"
                onClick={() => setFocusedAgentId(step.agentId)}
                className={`w-full text-left px-5 py-4 transition-colors cursor-pointer ${
                  isFocused ? 'bg-sky-50/40' : 'hover:bg-slate-50'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {step.status === 'completed' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    ) : step.status === 'running' ? (
                      <Loader2 className="w-4 h-4 text-sky-600 animate-spin shrink-0" />
                    ) : step.status === 'error' ? (
                      <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                    ) : (
                      <Clock className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                    <span className="text-sm font-semibold text-slate-900">{step.agentName}</span>
                    <span className="text-xs text-slate-400" aria-hidden="true">·</span>
                    <span className="text-xs text-slate-500 truncate">{step.role}</span>
                  </div>

                  <div className="flex items-center gap-3 text-xs font-mono text-slate-500 tabular-nums shrink-0">
                    <span>{step.toolUsed}</span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={
                        step.status === 'completed'
                          ? 'text-emerald-700 font-medium'
                          : step.status === 'running'
                            ? 'text-sky-700 font-medium'
                            : 'text-slate-500'
                      }
                    >
                      {statusLabel(step.status)}
                    </span>
                    {step.durationMs ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{step.durationMs}ms</span>
                      </>
                    ) : null}
                  </div>
                </div>

                <div className="mt-2 pl-6.5 space-y-1">
                  <div className="text-sm text-slate-800 font-medium">{step.action}</div>
                  <p className="text-xs text-slate-600">{step.detail}</p>
                  {step.outputSummary && (
                    <p className="text-xs text-slate-700 pt-0.5">
                      <span className="text-slate-400">Output — </span>
                      {step.outputSummary}
                    </p>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
