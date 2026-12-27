"use client";

import { useState } from "react";
import styles from "./demo.module.css";

const scenarios = {
  fallback: {
    label: "Provider fallback",
    description:
      "Replay the verified request that excluded OpenAI with the contest chaos header.",
    outcome: "Gemini served the request",
    details: "HTTP 200 in 2.26 seconds · 13 input tokens · 1 output token",
    steps: [
      ["Route selected", "The team’s priority policy preferred OpenAI."],
      [
        "Provider excluded",
        "The chaos header made OpenAI unavailable for this request.",
      ],
      ["Completion returned", "Gemini handled the first provider attempt."],
      [
        "Usage settled",
        "The gateway recorded ₹0.000475 at the configured rate.",
      ],
    ],
  },
  refund: {
    label: "Refund eligibility",
    description:
      "Try a sample support case for a missing item in a delivered order.",
    outcome: "Eligible for a ₹149 simulated refund",
    details:
      "Sample order DEMO-1001 · 1 missing Paneer wrap · confirmation required",
    steps: [
      [
        "Order looked up",
        "get_order checks that the order belongs to the signed-in customer.",
      ],
      [
        "Eligibility checked",
        "check_refund_eligibility applies the policy to the stored order and item price.",
      ],
      [
        "Quote returned",
        "₹149 comes from the line price for one missing item.",
      ],
      [
        "Confirmation required",
        "A customer approves the exact quote before the app can record a simulated refund.",
      ],
    ],
  },
} as const;

export const DemoReplay = () => {
  const [scenario, setScenario] = useState<keyof typeof scenarios>("fallback");
  const current = scenarios[scenario];

  return (
    <section className={styles.replay} aria-label="Demo replay">
      <div className={styles.switcher}>
        {Object.entries(scenarios).map(([id, item]) => (
          <button
            key={id}
            type="button"
            aria-pressed={scenario === id}
            onClick={() => setScenario(id as keyof typeof scenarios)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className={styles.result} aria-live="polite">
        <p>{current.description}</p>
        <h2>{current.outcome}</h2>
        <p className={styles.metrics}>{current.details}</p>
        <ol className={styles.timeline}>
          {current.steps.map(([title, detail]) => (
            <li key={title}>
              <strong>{title}</strong>
              <span>{detail}</span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
};
