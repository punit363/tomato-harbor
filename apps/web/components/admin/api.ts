export type AdminApi = (
  path: string,
  method?: string,
  body?: unknown,
) => Promise<Record<string, unknown>>;

export const adminApi =
  (key: string): AdminApi =>
  async (path, method = "GET", body) => {
    const response = await fetch(`/api/admin/${path}`, {
      method,
      headers: {
        authorization: `Bearer ${key}`,
        "content-type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
    const data = response.status === 204 ? {} : await response.json();

    if (!response.ok) throw new Error(data.error?.code ?? "Request failed");

    return data;
  };
