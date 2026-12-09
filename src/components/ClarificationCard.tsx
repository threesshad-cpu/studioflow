"use client";

import { useState } from "react";
import type { AgentQuestion, ClarificationAnswerPayload, PendingInput } from "@/types/studio";

type ClarificationCardProps = {
  input: PendingInput;
  disabled: boolean;
  onAnswer: (inputRequestId: string, answer: ClarificationAnswerPayload) => void;
};

export function ClarificationCard({ input, disabled, onAnswer }: ClarificationCardProps) {
  const [selected, setSelected] = useState<Record<string, string[]>>({});
  const [customText, setCustomText] = useState<Record<string, string>>({});

  if (input.kind === "approval") {
    return (
      <div className="clarification-card">
        <div className="clarification-title">APPROVAL REQUIRED</div>
        <p className="clarification-prompt">{input.prompt}</p>
        <div className="clarification-actions">
          <button
            type="button"
            className="clarification-submit"
            disabled={disabled}
            onClick={() => onAnswer(input.id, { kind: "approval", decision: "approve" })}
          >
            Approve &amp; continue
          </button>
          <button
            type="button"
            className="clarification-secondary"
            disabled={disabled}
            onClick={() => onAnswer(input.id, { kind: "approval", decision: "reject" })}
          >
            Reject
          </button>
        </div>
      </div>
    );
  }

  const questions = input.questions ?? [];

  function toggleOption(question: AgentQuestion, optionId: string) {
    setSelected((prev) => {
      const current = prev[question.id] ?? [];
      if (question.multiple) {
        const exists = current.includes(optionId);
        return {
          ...prev,
          [question.id]: exists ? current.filter((id) => id !== optionId) : [...current, optionId],
        };
      }
      return {
        ...prev,
        [question.id]: [optionId],
      };
    });
  }

  const canSubmit = questions.every((q) => {
    const picks = selected[q.id] ?? [];
    const text = (customText[q.id] ?? "").trim();
    return picks.length > 0 || (q.allow_text && text.length > 0);
  });

  function submitAnswers() {
    if (!canSubmit || disabled) return;
    onAnswer(input.id, {
      kind: "answers",
      answers: questions.map((q) => ({
        question_id: q.id,
        selected_option_ids: selected[q.id] ?? [],
        ...(q.allow_text && customText[q.id]?.trim() ? { text: customText[q.id].trim() } : {}),
      })),
    });
  }

  return (
    <div className="clarification-card">
      <div className="clarification-title">CLARIFICATION NEEDED</div>
      {input.prompt && <p className="clarification-prompt">{input.prompt}</p>}
      {questions.map((q) => (
        <div className="clarification-question" key={q.id}>
          <div className="clarification-q-text">{q.text}</div>
          <div className="clarification-options">
            {q.options.map((opt) => {
              const active = (selected[q.id] ?? []).includes(opt.id);
              return (
                <button
                  type="button"
                  key={opt.id}
                  disabled={disabled}
                  className={`clarification-option ${active ? "active" : ""}`}
                  onClick={() => toggleOption(q, opt.id)}
                >
                  <strong>{opt.label}</strong>
                  {opt.description && <span>{opt.description}</span>}
                </button>
              );
            })}
          </div>
          {q.allow_text && (
            <input
              type="text"
              className="clarification-input"
              aria-label={`Custom note for ${q.text}`}
              placeholder="Optional custom note…"
              value={customText[q.id] ?? ""}
              disabled={disabled}
              onChange={(e) =>
                setCustomText((prev) => ({ ...prev, [q.id]: e.target.value }))
              }
            />
          )}
        </div>
      ))}
      <div className="clarification-actions">
        <button
          type="button"
          className="clarification-submit"
          disabled={!canSubmit || disabled}
          onClick={submitAnswers}
        >
          Continue
        </button>
      </div>
    </div>
  );
}
