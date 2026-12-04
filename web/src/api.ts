export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public errors?: string[],
  ) {
    super(message);
  }
}

export interface ApiOptions {
  getToken: () => string | null;
  fetchImpl?: typeof fetch;
  onUnauthorized?: () => void;
}

export interface Api {
  get<T = unknown>(path: string): Promise<T>;
  post<T = unknown>(path: string, body?: unknown): Promise<T>;
  patch<T = unknown>(path: string, body?: unknown): Promise<T>;
  del<T = unknown>(path: string): Promise<T>;
  postBlob(path: string): Promise<Blob>;
}

export function createApi(opts: ApiOptions): Api {
  async function send(method: string, path: string, body?: unknown): Promise<Response> {
    const headers: Record<string, string> = {};
    const token = opts.getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    let res: Response;
    try {
      res = await (opts.fetchImpl ?? fetch)(`/api${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new ApiError(0, 'Cannot reach the server.');
    }
    if (!res.ok) {
      let data: { error?: string; errors?: string[] } = {};
      try {
        data = await res.json();
      } catch {
        // not JSON
      }
      if (res.status === 401) opts.onUnauthorized?.();
      throw new ApiError(res.status, data.error ?? `Something went wrong (${res.status}).`, data.errors);
    }
    return res;
  }
  const json = async <T,>(method: string, path: string, body?: unknown) => (await (await send(method, path, body)).json()) as T;
  return {
    get: (p) => json('GET', p),
    post: (p, b) => json('POST', p, b),
    patch: (p, b) => json('PATCH', p, b),
    del: (p) => json('DELETE', p),
    postBlob: async (p) => (await send('POST', p)).blob(),
  };
}

export function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : 'Something went wrong.';
}
