import Link from "next/link";
import { useState } from "react";
import { Brand } from "../brand";
import { Icon } from "../icon";

const groups = [
  { title: "Workspace", items: ["Teams", "API keys", "Budgets"] },
  { title: "Gateway", items: ["Routing", "Guardrails", "Cache"] },
  { title: "Monitoring", items: ["Analytics", "Traces"] },
  { title: "Testing", items: ["Evaluations", "Experiments"] },
] as const;

export type Section = (typeof groups)[number]["items"][number];

export const sectionHelp: Record<Section, string> = {
  Teams: "Manage team access, request limits and API keys.",
  "API keys": "Issue and revoke keys for the selected team.",
  Budgets: "Manage spending and token limits for this team.",
  Routing: "Choose which providers handle your requests and in what order.",
  Guardrails: "Choose the topics this team’s requests must avoid.",
  Cache: "Manage how this team reuses previous responses.",
  Analytics: "Review gateway traffic, latency and confirmed spend.",
  Traces: "Follow each request from routing through settlement.",
  Evaluations: "Compare prompt versions and models on the same dataset.",
  Experiments: "Inspect A/B routing and shadow requests.",
};

type SidebarProps = {
  demo: boolean;
  section: Section;
  select: (section: Section) => void;
};

export const Sidebar = ({ demo, section, select }: SidebarProps) => {
  const [open, setOpen] = useState(false);

  return (
    <aside className="sidebar">
      <div className="sidebar-top">
        <Brand />
        <button
          type="button"
          className="menu-toggle"
          aria-controls="admin-nav"
          aria-expanded={open}
          aria-label="Menu"
          onClick={() => setOpen(!open)}
        >
          <Icon name={open ? "close" : "menu"} />
        </button>
      </div>
      <nav id="admin-nav" aria-label="Administration" data-open={open}>
        {groups.map((group) => (
          <div key={group.title}>
            <p>{group.title}</p>
            {group.items.map((item) => (
              <button
                type="button"
                key={item}
                aria-current={item === section ? "page" : undefined}
                onClick={() => {
                  select(item);
                  setOpen(false);
                }}
              >
                <Icon name={item} /> {item}
              </button>
            ))}
          </div>
        ))}
        <Link href={demo ? "/" : "/refund"}>
          <Icon name={demo ? "route" : "receipt"} />
          {demo ? "Public walkthrough" : "Refund demo"}
          <Icon name="external" />
        </Link>
      </nav>
    </aside>
  );
};
