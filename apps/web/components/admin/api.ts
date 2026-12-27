export type AdminApi = (
  path: string,
  method?: string,
  body?: unknown,
) => Promise<Record<string, unknown>>;

export const adminApi =
  (
    onUnauthorized: () => void,
    base: "/api/admin" | "/demo/api" = "/api/admin",
  ): AdminApi =>
  async (path, method = "GET", body) => {
    const response = await fetch(`${base}/${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });

    if (response.status === 401) onUnauthorized();

    const data = response.status === 204 ? {} : await response.json();

    if (!response.ok) throw new Error(data.error?.code ?? "Request failed");

    return data;
  };
