/**
 * Deletes one user: first their ride files, then the account (which takes their profile and
 * ride rows with it). In that order, because nothing links the files to the account once it's
 * gone. Run through scripts/delete-user.ts; see docs/ADMIN.md.
 */
export const RIDES_BUCKET = 'rides';
const PAGE = 100;

type Result<T> = Promise<{ data: T; error: { message: string } | null }>;

/** The parts of a Supabase client (made with the secret key) that this uses. */
export interface AdminClient {
  storage: {
    from(bucket: string): {
      list(folder: string, options: { limit: number }): Result<{ name: string }[] | null>;
      remove(paths: string[]): Result<unknown[] | null>;
    };
  };
  auth: { admin: { deleteUser(id: string): Result<unknown> } };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUserId = (v: string): boolean => UUID.test(v);

/** The paths of the user's ride files, a page at a time. */
export async function listUserFiles(db: AdminClient, userId: string): Promise<string[]> {
  // An empty or partial id would list other people's folders.
  if (!isUserId(userId)) throw new Error(`Not a user id: "${userId}"`);
  const { data, error } = await db.storage.from(RIDES_BUCKET).list(userId, { limit: PAGE });
  if (error) throw new Error(`Couldn't list the ride files: ${error.message}`);
  return (data ?? []).map((f) => `${userId}/${f.name}`);
}

/** Returns how many files were deleted. Stops before touching the account if any file remains. */
export async function deleteUser(db: AdminClient, userId: string): Promise<number> {
  let deleted = 0;
  for (let files = await listUserFiles(db, userId); files.length > 0; files = await listUserFiles(db, userId)) {
    const { data, error } = await db.storage.from(RIDES_BUCKET).remove(files);
    if (error) throw new Error(`Couldn't delete ride files: ${error.message}. The account was not deleted.`);
    // Nothing removed would mean listing the same files for ever.
    if (!data?.length) throw new Error('The ride files could not be removed. The account was not deleted.');
    deleted += data.length;
  }
  const { error } = await db.auth.admin.deleteUser(userId);
  if (error) throw new Error(`Ride files deleted, but not the account: ${error.message}`);
  return deleted;
}
