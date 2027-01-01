const paths = {
  arrow: "M4 12h16m-7-7 7 7-7 7",
  external: "M5 19 19 5M6 5h13v13",
  route:
    "M4 5h2c8 0 4 14 12 14h2m-4-4 4 4-4 4M4 19h2q2 0 3-2M14 7q1-2 4-2h2m-4-4 4 4-4 4",
  receipt: "M5 21V3l3 2 4-2 4 2 3-2v18l-3-2-4 2-4-2-3 2ZM9 10h6m-6 4h4",
  check: "m5 12 5 5L20 7",
  lock: "M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 4v3",
  code: "m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16",
  menu: "M3 5h18M3 12h18M3 19h18",
  close: "M5 5l14 14M5 19 19 5",
  Teams:
    "M2 20v-2a6 5 0 0 1 12 0v2M4.5 7a3.5 3.5 0 1 0 7 0 3.5 3.5 0 1 0-7 0M16 4a3 3 0 0 1 0 6m1 3q5 0 5 7",
  "API keys": "M14 4a6 6 0 1 1-1 10l-3 3H7v3H3v-4l7-7a6 6 0 0 1 4-5ZM16 8h.1",
  Budgets: "M20 8H4a2 2 0 0 1 0-4h14v4M2 6v12q0 2 2 2h16V8m0 4h-6v4h6",
  Routing: "M5 20V4l-3 3m3-3 3 3m-3 9q0-5 6-5h3q5 0 5-7m-3 3 3-3 3 3",
  Guardrails: "M12 2 3 6v5q0 7 9 11 9-4 9-11V6ZM8 12l3 3 5-6",
  Cache:
    "M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0",
  Analytics: "M4 20V10m8 10V4m8 16v-7",
  Traces: "M2 12h5l3-9 4 18 3-9h5",
  Evaluations: "M8 4H5v17h14V4h-3M9 2h6v5H9ZM8 13l3 3 5-6",
  Experiments: "M8 3h8m-6 0v7L4 19q-1 2 2 2h12q3 0 2-2l-6-9V3M7 15h10",
};

export const Icon = ({ name }: { name: keyof typeof paths }) => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.7"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d={paths[name]} />
  </svg>
);
