/**
 * npm run delete-user -- <user id>            shows who would be deleted
 * npm run delete-user -- <user id> --confirm  deletes their ride files, then the account
 *
 * Needs SUPABASE_URL and SUPABASE_SECRET_KEY in the environment. The secret key can do
 * anything to the database: set it for this terminal only, never in a file in this repo.
 */
import { createClient } from '@supabase/supabase-js';
import { deleteUser, isUserId, listUserFiles } from './deleteUser.ts';

const [userId = '', flag] = process.argv.slice(2);
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

if (!isUserId(userId)) fail('Usage: npm run delete-user -- <user id> [--confirm]');
if (!url || !key) fail('Set SUPABASE_URL and SUPABASE_SECRET_KEY first (see docs/ADMIN.md).');

const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

const { data, error } = await db.auth.admin.getUserById(userId);
if (error || !data.user) fail(`No user ${userId}: ${error?.message ?? 'not found'}`);
console.log(`User:  ${data.user.email ?? '(no email)'}  ${userId}`);

if (flag !== '--confirm') {
  const files = await listUserFiles(db, userId);
  console.log(`Ride files: ${files.length}${files.length === 100 ? ' or more' : ''}`);
  console.log('Nothing deleted. Add --confirm to delete the files and the account. This cannot be undone.');
} else {
  const count = await deleteUser(db, userId);
  console.log(`Deleted ${count} ride file(s) and the account, with its profile and rides.`);
}
