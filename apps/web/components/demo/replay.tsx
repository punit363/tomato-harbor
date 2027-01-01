"use client";

import { useState } from "react";
import { Icon } from "../icon";
import styles from "./demo.module.css";

const scenarios = {
  fallback: {
    label: "Provider fallback",
    icon: "route",
    description:
      "The team preferred OpenAI. A test header excluded it for this request.",
    outcome: "Gemini served the request",
    facts: [
      ["Status", "HTTP 200"],
      ["Latency", "2.26 s"],
      ["Input tokens", "13"],
      ["Output tokens", "1"],
    ],
    steps: [
      ["Route selected", "The gateway applied the team’s priority policy."],
      ["Provider excluded", "The chaos header simulated an OpenAI outage."],
      ["Completion returned", "Gemini handled the first provider attempt."],
      [
        "Usage settled",
        "The gateway recorded ₹0.000475 at the configured rate.",
      ],
    ],
  },
  refund: {
    label: "Refund eligibility",
    icon: "receipt",
    description:
      "A customer reported one missing Paneer wrap in a delivered order.",
    outcome: "Eligible for a ₹149 simulated refund",
    facts: [
      ["Order", "DEMO-1001"],
      ["Missing", "1 item"],
      ["Quote", "₹149"],
      ["Approval", "Required"],
    ],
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
    <section className={styles.replay} aria-label="Demo replay" data-ui="">
      <div className={styles.replayTitle}>
        <Icon name="Traces" /> Request replay
      </div>
      <div className={styles.switcher}>
        {Object.entries(scenarios).map(([id, item]) => (
          <button
            key={id}
            type="button"
            aria-pressed={scenario === id}
            onClick={() => setScenario(id as keyof typeof scenarios)}
          >
            <Icon name={item.icon} /> {item.label}
          </button>
        ))}
      </div>
      <div className={styles.result} aria-live="polite">
        <h2>{current.outcome}</h2>
        <p>{current.description}</p>
        <dl className={styles.facts}>
          {current.facts.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <ol className={styles.timeline}>
          {current.steps.map(([title, detail]) => (
            <li key={title}>
              <Icon name="check" />
              <strong>{title}</strong>
              <span>{detail}</span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
};
