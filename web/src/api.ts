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
  getToken: () => string | null | Promise<string | null>;
  fetchImpl?: typeof fetch;
  onUnauthorized?: () => void;
  /** Called with the number of running requests each time it changes (for a loading indicator). */
  onBusyChange?: (running: number) => void;
}

export interface Api {
  get<T = unknown>(path: string): Promise<T>;
  post<T = unknown>(path: string, body?: unknown): Promise<T>;
  patch<T = unknown>(path: string, body?: unknown): Promise<T>;
  del<T = unknown>(path: string, body?: unknown): Promise<T>;
  postBlob(path: string): Promise<Blob>;
  /** Who is signed in, and their account. */
  me(): Promise<Me>;
  /** The last loaded answer for this path, without a request. Shown while the page asks again. */
  peek<T = unknown>(path: string): T | undefined;
  /** Empties what peek remembers. */
  forget(): void;
}

export interface Me {
  email: string;
  /** True for the super admin account, which can't delete itself. */
  isSuperAdmin: boolean;
  account: {
    id: string;
    timezone: string;
    callMinutesPerMonth: number;
    maxPeople: number;
    plan: { id: string; name: string; callsEnabled: boolean };
  };
}

export function createApi(opts: ApiOptions): Api {
  let running = 0;
  async function track<T>(work: () => Promise<T>): Promise<T> {
    opts.onBusyChange?.(++running);
    try {
      return await work();
    } finally {
      opts.onBusyChange?.(--running);
    }
  }
  async function send(method: string, path: string, body?: unknown): Promise<Response> {
    const headers: Record<string, string> = { 'X-Timezone': Intl.DateTimeFormat().resolvedOptions().timeZone };
    const token = await opts.getToken();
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
  // Health data: in the memory of this open tab only, never in browser storage.
  const remembered = new Map<string, unknown>();
  // Goes up each time the memory is emptied, so a GET that started before that does not put its old answer back.
  let generation = 0;
  function forget() {
    generation++;
    remembered.clear();
  }
  const get = <T,>(path: string) =>
    track(async () => {
      const startedIn = generation;
      const data = (await (await send('GET', path)).json()) as T;
      if (startedIn === generation) remembered.set(path, data);
      return data;
    });
  /** A write can change any page, and a failed one may still have changed something: empty the memory both times. */
  const write = <T,>(work: () => Promise<T>) =>
    track(async () => {
      try {
        return await work();
      } finally {
        forget();
      }
    });
  const json = <T,>(method: string, path: string, body?: unknown) => write(async () => (await (await send(method, path, body)).json()) as T);
  return {
    me: () => get<Me>('/me'),
    get,
    post: (p, b) => json('POST', p, b),
    patch: (p, b) => json('PATCH', p, b),
    del: (p, b) => json('DELETE', p, b),
    postBlob: (p) => write(async () => (await send('POST', p)).blob()),
    peek: <T,>(p: string) => remembered.get(p) as T | undefined,
    forget,
  };
}

export function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : 'Something went wrong.';
}
