"use client";

import type { OperationProgress } from "@/types/studio";

export function OperationTimeline({ operations }: { operations: OperationProgress[] }) {
  if (!operations.length) return null;

  return (
    <div className="ops-timeline" aria-label="Operation progress">
      {operations.map((op) => {
        const isRunning = op.status === "in_progress" || op.status === "queued";
        const hasRatio =
          typeof op.completed === "number" &&
          typeof op.total === "number" &&
          op.total > 0;
        const pct = hasRatio
          ? Math.max(8, Math.min(100, Math.round((op.completed! / op.total!) * 100)))
          : undefined;

        return (
          <div className={`op-card op-${op.status}`} key={op.id}>
            <div className="op-header">
              <span className="op-dot" aria-hidden="true" />
              <strong>{op.name}</strong>
              <span className="op-status">{op.status.replaceAll("_", " ")}</span>
            </div>
            {(op.message || hasRatio) && (
              <div className="op-meta">
                {op.message ? <span>{op.message}</span> : <span />}
                {hasRatio && (
                  <span>
                    Step {op.completed}/{op.total}
                  </span>
                )}
              </div>
            )}
            {isRunning && (
              <div className="op-progress-track" aria-hidden="true">
                <div
                  className={`op-progress-bar ${pct === undefined ? "indeterminate" : ""}`}
                  style={pct !== undefined ? { width: `${pct}%` } : undefined}
                />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
