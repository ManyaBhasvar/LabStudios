"use client";

import { useState } from "react";
import { Loader2, MessageSquareWarning, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { MAX_USER_INPUT_CHARS } from "@/lib/runs/schemas";

export function ClarificationForm({
  pendingQuestion,
  isSubmitting,
  onSubmitInput,
}: {
  pendingQuestion: {
    question: string;
    requestedAt: string;
    stepSequence: number;
  };
  isSubmitting: boolean;
  onSubmitInput: (answer: string) => Promise<boolean>;
}) {
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting) return;

    const trimmed = answer.trim();
    if (!trimmed) {
      setError("Enter a clarification response before continuing.");
      return;
    }
    if (trimmed.length > MAX_USER_INPUT_CHARS) {
      setError(
        `Clarification response must be at most ${MAX_USER_INPUT_CHARS} characters.`
      );
      return;
    }

    setError(null);
    const ok = await onSubmitInput(trimmed);
    if (ok) {
      setAnswer("");
    }
  }

  return (
    <section
      aria-label="Clarification required"
      className="flex flex-col gap-4 rounded-lg border border-warning/40 bg-warning/8 p-4"
    >
      <div className="flex items-start gap-2.5">
        <MessageSquareWarning
          className="mt-0.5 size-4 shrink-0 text-warning"
          aria-hidden="true"
        />
        <div className="flex flex-col gap-1">
          <h2 className="text-sm font-semibold text-foreground">
            Clarification Required (Step {pendingQuestion.stepSequence})
          </h2>
          <p className="text-sm leading-relaxed text-foreground">
            {pendingQuestion.question}
          </p>
        </div>
      </div>

      <form noValidate onSubmit={handleSubmit} className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="clarification-answer">Your Response</Label>
            <span className="font-mono text-xs text-muted-foreground tabular-nums">
              {answer.length.toLocaleString("en-US")} /{" "}
              {MAX_USER_INPUT_CHARS.toLocaleString("en-US")}
            </span>
          </div>
          <Textarea
            id="clarification-answer"
            rows={3}
            value={answer}
            maxLength={MAX_USER_INPUT_CHARS}
            placeholder="Provide only the requested clarification. Original objective and agent configuration remain protected."
            onChange={(e) => {
              setAnswer(e.target.value);
              if (error) setError(null);
            }}
            aria-invalid={Boolean(error)}
          />
          {error ? (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          ) : null}
        </div>

        <div className="flex justify-end">
          <Button type="submit" size="sm" disabled={isSubmitting}>
            {isSubmitting ? (
              <>
                <Loader2
                  className="animate-spin"
                  data-icon="inline-start"
                  aria-hidden="true"
                />
                <span>Submitting...</span>
              </>
            ) : (
              <>
                <Send data-icon="inline-start" aria-hidden="true" />
                <span>Submit Clarification</span>
              </>
            )}
          </Button>
        </div>
      </form>
    </section>
  );
}
