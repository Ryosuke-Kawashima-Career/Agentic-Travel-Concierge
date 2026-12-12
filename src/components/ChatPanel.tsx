import React, { useEffect, useRef } from 'react';
import { ArrowUp, ArrowUpRight, Loader2, Network } from 'lucide-react';
import type { ChatMessage, SwarmRun } from '../types/travel.ts';

interface ChatPanelProps {
  messages: ChatMessage[];
  inputValue: string;
  onInputChange: (value: string) => void;
  onSendMessage: (message: string) => void;
  isPlanning: boolean;
  activeRun: SwarmRun | null;
  onInspectSwarm: (runId?: string) => void;
}

export const ChatPanel: React.FC<ChatPanelProps> = ({
  messages,
  inputValue,
  onInputChange,
  onSendMessage,
  isPlanning,
  activeRun,
  onInspectSwarm,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isPlanning, activeRun]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputValue.trim();
    if (!trimmed || isPlanning) return;
    onSendMessage(trimmed);
  };

  const runningAgents = activeRun
    ? activeRun.steps.filter((s) => s.status === 'running')
    : [];

  return (
    <aside className="flex flex-col h-full bg-white border-r border-slate-200">
      <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Travel Planner Chat</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Request a trip or give natural-language feedback
          </p>
        </div>
        <button
          type="button"
          onClick={() => onInspectSwarm(activeRun?.id)}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-950 bg-slate-100 hover:bg-slate-200/80 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Network className="w-3.5 h-3.5" />
          Swarm
        </button>
      </div>

      {/* Live Agent Execution Banner when SSE stream is actively running */}
      {isPlanning && activeRun && (
        <div className="px-5 py-3 bg-sky-50/70 border-b border-sky-200/80">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Loader2 className="w-3.5 h-3.5 text-sky-700 animate-spin shrink-0" />
              <span className="text-xs font-medium text-sky-950 truncate">
                {runningAgents.length > 0
                  ? `${runningAgents.map((a) => a.agentName).join(', ')} working`
                  : 'Coordinating agent swarm'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onInspectSwarm(activeRun.id)}
              className="text-xs font-medium text-sky-800 hover:text-sky-950 underline underline-offset-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Inspect live
            </button>
          </div>
          <div className="mt-2 flex items-center gap-3 text-[11px] text-sky-800/80 tabular-nums">
            <span>
              {activeRun.steps.filter((s) => s.status === 'completed').length} of{' '}
              {activeRun.steps.length} agents complete
            </span>
          </div>
        </div>
      )}

      {/* Conversation History */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-5 py-5 space-y-5">
        {messages.map((msg) => {
          const isUser = msg.role === 'user';
          return (
            <div key={msg.id} className={isUser ? 'flex flex-col items-end' : 'flex flex-col items-start'}>
              <div
                className={
                  isUser
                    ? 'max-w-[88%] rounded-xl bg-slate-900 text-white px-4 py-3 text-sm leading-relaxed'
                    : 'w-full text-sm leading-relaxed text-slate-800'
                }
              >
                {!isUser && (
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="text-xs font-semibold text-slate-900">Meridian Concierge</span>
                    {msg.swarmRunId && (
                      <button
                        type="button"
                        onClick={() => onInspectSwarm(msg.swarmRunId)}
                        className="inline-flex items-center gap-1 text-xs text-sky-700 hover:text-sky-900 font-medium cursor-pointer"
                      >
                        View agent trace
                        <ArrowUpRight className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                )}

                <p className="whitespace-pre-wrap">{msg.content}</p>

                {!isUser && msg.appliedChanges && msg.appliedChanges.length > 0 && (
                  <div className="mt-3 pt-3 border-t border-slate-100 space-y-1.5">
                    <div className="text-xs font-medium text-slate-500">Applied to proposal</div>
                    <ul className="space-y-1">
                      {msg.appliedChanges.map((change, i) => (
                        <li key={i} className="text-xs text-slate-700 flex items-start gap-2">
                          <span className="text-slate-400 select-none">—</span>
                          <span>{change}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              {!isUser && msg.suggestedFollowups && msg.suggestedFollowups.length > 0 && (
                <div className="mt-3 w-full space-y-1.5">
                  <div className="text-xs text-slate-500">Try asking or giving feedback</div>
                  <div className="flex flex-col gap-1.5">
                    {msg.suggestedFollowups.map((prompt, idx) => (
                      <button
                        key={idx}
                        type="button"
                        disabled={isPlanning}
                        onClick={() => onSendMessage(prompt)}
                        className="text-left px-3 py-2 text-xs text-slate-700 hover:text-slate-950 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {isPlanning && (
          <div className="space-y-2 py-2">
            <div className="h-3 w-32 bg-slate-200 rounded animate-pulse" />
            <div className="h-3 w-full bg-slate-100 rounded animate-pulse" />
            <div className="h-3 w-4/5 bg-slate-100 rounded animate-pulse" />
          </div>
        )}
      </div>

      {/* Composer */}
      <form onSubmit={handleSubmit} className="p-4 border-t border-slate-200 bg-slate-50/70">
        <div className="relative flex items-end gap-2 bg-white border border-slate-300 focus-within:border-sky-600 focus-within:ring-2 focus-within:ring-sky-600/15 rounded-xl p-2 transition-all">
          <textarea
            rows={2}
            value={inputValue}
            onChange={(e) => onInputChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSubmit(e);
              }
            }}
            placeholder="Plan a trip or refine this proposal (e.g. swap hotel to Agoda under $280/night)..."
            disabled={isPlanning}
            className="flex-1 resize-none bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none px-2 py-1 leading-relaxed"
          />
          <button
            type="submit"
            disabled={isPlanning || !inputValue.trim()}
            aria-label="Send message"
            className="h-9 w-9 inline-flex items-center justify-center rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:bg-slate-300 transition-colors shrink-0 cursor-pointer"
          >
            {isPlanning ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <ArrowUp className="w-4 h-4" />
            )}
          </button>
        </div>
        <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500 px-1">
          <span>Enter to send · Shift+Enter for new line</span>
          <span>Live multi-agent planner</span>
        </div>
      </form>
    </aside>
  );
};
