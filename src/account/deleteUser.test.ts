import { describe, expect, it } from 'vitest';
import { type AdminClient, deleteUser, listUserFiles } from '../../scripts/deleteUser';

const ID = '3f2b8c1e-9d4a-4e6f-8b7c-1a2b3c4d5e6f';

/** A pretend Supabase holding `fileCount` ride files; records what happens, in order. */
function fakeDb(fileCount: number, opts: { removeError?: string; removeNothing?: boolean } = {}) {
  let files = Array.from({ length: fileCount }, (_, i) => ({ name: `${i}.fit` }));
  const log: string[] = [];
  const db: AdminClient = {
    storage: {
      from: (bucket) => ({
        list: async (folder, { limit }) => {
          log.push(`list ${bucket}/${folder}`);
          return { data: files.slice(0, limit), error: null };
        },
        remove: async (paths) => {
          if (opts.removeError) return { data: null, error: { message: opts.removeError } };
          if (opts.removeNothing) return { data: [], error: null };
          log.push(`remove ${paths.length}`);
          files = files.filter((f) => !paths.includes(`${ID}/${f.name}`));
          return { data: paths, error: null };
        },
      }),
    },
    auth: {
      admin: {
        deleteUser: async (id) => {
          log.push(`delete user ${id}`);
          return { data: null, error: null };
        },
      },
    },
  };
  return { db, log, left: () => files.length };
}

describe('deleting a user', () => {
  it('removes every ride file, page by page, and only then the account', async () => {
    const f = fakeDb(250);
    await expect(deleteUser(f.db, ID)).resolves.toBe(250);
    expect(f.left()).toBe(0);
    expect(f.log.filter((l) => l.startsWith('remove'))).toEqual(['remove 100', 'remove 100', 'remove 50']);
    expect(f.log.at(-1)).toBe(`delete user ${ID}`);
  });

  it('deletes the account of someone with no rides', async () => {
    const f = fakeDb(0);
    await expect(deleteUser(f.db, ID)).resolves.toBe(0);
    expect(f.log.at(-1)).toBe(`delete user ${ID}`);
  });

  it.each([{ removeError: 'denied' }, { removeNothing: true }])('keeps the account if files remain (%o)', async (opts) => {
    const f = fakeDb(3, opts);
    await expect(deleteUser(f.db, ID)).rejects.toThrow(/account was not deleted/);
    expect(f.log.some((l) => l.startsWith('delete user'))).toBe(false);
  });

  it('refuses anything that is not a full user id, which could match other folders', async () => {
    const f = fakeDb(3);
    for (const bad of ['', 'abc', `${ID}/`, '*']) await expect(listUserFiles(f.db, bad)).rejects.toThrow(/Not a user id/);
    expect(f.log).toEqual([]);
  });
});
