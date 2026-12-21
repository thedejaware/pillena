import { describe, expect, it } from 'vitest';
import { allPages } from '../src/repo/supabase.js';

describe('allPages: Supabase cuts a result at 1000 rows', () => {
  const rows = Array.from({ length: 7 }, (_, i) => ({ id: i }));
  const source = (calls: Array<[number, number]>) => async (from: number, to: number) => {
    calls.push([from, to]);
    return { data: rows.slice(from, to + 1), error: null };
  };

  it('keeps asking until a short page comes back, and returns every row in order', async () => {
    const calls: Array<[number, number]> = [];
    expect(await allPages(source(calls), 'test', 3)).toEqual(rows);
    expect(calls).toEqual([[0, 2], [3, 5], [6, 8]]);
  });

  it('a full last page costs one more (empty) request', async () => {
    const calls: Array<[number, number]> = [];
    expect((await allPages(source(calls), 'test', 7)).length).toBe(7);
    expect(calls).toEqual([[0, 6], [7, 13]]);
  });

  it('throws when a page fails', async () => {
    await expect(allPages(async () => ({ data: null, error: { message: 'boom' } }), 'test')).rejects.toThrow('boom');
  });
});
