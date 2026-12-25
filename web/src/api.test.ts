// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { ApiError, createApi } from './api';

function fakeFetch(status: number, data: unknown) {
  return vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } }));
}

describe('api client', () => {
  it('reports how many requests are running, also when one fails', async () => {
    const seen: number[] = [];
    let release!: () => void;
    const f = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          release = () => resolve(new Response(JSON.stringify({ error: 'nope' }), { status: 500 }));
        }),
    );
    const api = createApi({ getToken: () => 't', fetchImpl: f as never, onBusyChange: (n) => seen.push(n) });
    const p = api.get('/x').catch(() => 'failed');
    expect(seen).toEqual([1]);
    await vi.waitFor(() => expect(f).toHaveBeenCalled()); // the token is read first
    release();
    expect(await p).toBe('failed');
    expect(seen).toEqual([1, 0]);
  });

  it('sends the bearer token and JSON body', async () => {
    const f = fakeFetch(200, { ok: true });
    const api = createApi({ getToken: () => 'tok', fetchImpl: f as never });
    await api.post('/people', { name: 'Sara' });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe('/api/people');
    expect(init?.method).toBe('POST');
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer tok');
    expect(init?.body).toBe(JSON.stringify({ name: 'Sara' }));
  });
  it('sends the browser time zone on every request', async () => {
    const f = fakeFetch(200, {});
    await createApi({ getToken: () => 't', fetchImpl: f as never }).get('/people');
    expect((f.mock.calls[0]![1]?.headers as Record<string, string>)['X-Timezone']).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  });
  it('me() reads /api/me', async () => {
    const me = { email: 'a@example.com', account: { id: '1' } };
    const f = fakeFetch(200, me);
    expect(await createApi({ getToken: () => 't', fetchImpl: f as never }).me()).toEqual(me);
    expect(f.mock.calls[0]![0]).toBe('/api/me');
  });
  it('waits for an async token (fresh from Supabase)', async () => {
    const f = fakeFetch(200, {});
    await createApi({ getToken: async () => 'fresh', fetchImpl: f as never }).get('/people');
    expect((f.mock.calls[0]![1]?.headers as Record<string, string>).Authorization).toBe('Bearer fresh');
  });
  it('sends no Authorization header without a token', async () => {
    const f = fakeFetch(200, {});
    await createApi({ getToken: () => null, fetchImpl: f as never }).get('/public-config');
    expect((f.mock.calls[0]![1]?.headers as Record<string, string>).Authorization).toBeUndefined();
  });
  it('returns parsed JSON', async () => {
    const api = createApi({ getToken: () => 't', fetchImpl: fakeFetch(200, [1, 2]) as never });
    expect(await api.get('/x')).toEqual([1, 2]);
  });
  it('throws ApiError with the server message and errors list', async () => {
    const api = createApi({ getToken: () => 't', fetchImpl: fakeFetch(400, { error: 'Add at least one time.', errors: ['Add at least one time.', 'Another.'] }) as never });
    const err = (await api.post('/x', {}).catch((e) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(400);
    expect(err.message).toBe('Add at least one time.');
    expect(err.errors).toEqual(['Add at least one time.', 'Another.']);
  });
  it('calls onUnauthorized on 401', async () => {
    const onUnauthorized = vi.fn();
    const api = createApi({ getToken: () => 't', fetchImpl: fakeFetch(401, { error: 'Please sign in.' }) as never, onUnauthorized });
    await expect(api.get('/people')).rejects.toBeInstanceOf(ApiError);
    expect(onUnauthorized).toHaveBeenCalled();
  });
  it('gives a plain message when the network fails', async () => {
    const api = createApi({
      getToken: () => 't',
      fetchImpl: (async () => {
        throw new TypeError('fetch failed');
      }) as never,
    });
    await expect(api.get('/x')).rejects.toThrow('Cannot reach the server.');
  });
  it('postBlob returns a blob', async () => {
    const f = vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'audio/mpeg' } }));
    const blob = await createApi({ getToken: () => 't', fetchImpl: f as never }).postBlob('/medicines/1/voice-preview');
    expect(blob.size).toBe(3);
  });
  it('peek returns the last GET result, without a request', async () => {
    const f = fakeFetch(200, { email: 'a@example.com' });
    const api = createApi({ getToken: () => 't', fetchImpl: f as never });
    expect(api.peek('/me')).toBeUndefined();
    await api.me();
    expect(api.peek('/me')).toEqual({ email: 'a@example.com' });
    expect(f).toHaveBeenCalledTimes(1);
  });
  it('a write empties the memory, also when it fails', async () => {
    let status = 200;
    const api = createApi({ getToken: () => 't', fetchImpl: (async () => new Response('[1]', { status })) as never });
    await api.get('/people');
    await api.del('/people/1');
    expect(api.peek('/people')).toBeUndefined();
    await api.get('/people');
    expect(api.peek('/people')).toEqual([1]);
    status = 500;
    await expect(api.patch('/people/1', {})).rejects.toBeInstanceOf(ApiError);
    expect(api.peek('/people')).toBeUndefined();
  });
  it('a GET started before a write does not put its old answer back', async () => {
    let release!: () => void;
    const f = vi.fn((_url: string, init?: RequestInit) =>
      init?.method === 'GET' ? new Promise<Response>((r) => (release = () => r(new Response('["old"]')))) : Promise.resolve(new Response('{}')),
    );
    const api = createApi({ getToken: () => 't', fetchImpl: f as never });
    const get = api.get('/people');
    await vi.waitFor(() => expect(f).toHaveBeenCalled());
    await api.del('/people/1');
    release();
    expect(await get).toEqual(['old']);
    expect(api.peek('/people')).toBeUndefined();
  });
});
