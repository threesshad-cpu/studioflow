"use client";

import type { OperationProgress } from "@/types/studio";

export function OperationTimeline({ operations }: { operations: OperationProgress[] }) {
  if (!operations.length) return null;

  return (
    <div className="ops-timeline" aria-label="Operation progress">
      {operations.map((op) => (
        <div className={`op-card op-${op.status}`} key={op.id}>
          <div className="op-header">
            <span className="op-dot" aria-hidden="true" />
            <strong>{op.name}</strong>
            <span className="op-status">{op.status.replaceAll("_", " ")}</span>
          </div>
          {(op.message || (op.completed !== undefined && op.total !== undefined)) && (
            <div className="op-meta">
              {op.message ? <span>{op.message}</span> : <span />}
              {op.completed !== undefined && op.total !== undefined && (
                <span>
                  Step {op.completed}/{op.total}
                </span>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
