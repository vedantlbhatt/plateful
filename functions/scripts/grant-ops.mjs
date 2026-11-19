#!/usr/bin/env node
// Gives a team member access to the operations dashboard (custom claim role: 'ops').
//
//   node functions/scripts/grant-ops.mjs teammate@gatech.edu           grant
//   node functions/scripts/grant-ops.mjs teammate@gatech.edu --revoke  remove
//
// The account must already exist (create it in the Firebase console, Auth tab).
// Credentials: GOOGLE_APPLICATION_CREDENTIALS or `gcloud auth application-default login`.
// Set FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 (and GCLOUD_PROJECT=demo-plateful) for the emulator.
// The teammate signs out and back in for the new role to apply.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const [email, flag] = process.argv.slice(2);
if (!email) {
  console.error('Usage: node functions/scripts/grant-ops.mjs <email> [--revoke]');
  process.exit(1);
}
let projectId = process.env.GCLOUD_PROJECT;
if (!projectId && existsSync(join(root, '.firebaserc'))) {
  projectId = JSON.parse(readFileSync(join(root, '.firebaserc'), 'utf8')).projects?.default;
}
initializeApp(projectId ? { projectId } : undefined);

const user = await getAuth().getUserByEmail(email);
const claims = { ...(user.customClaims ?? {}) };
if (flag === '--revoke') delete claims.role;
else claims.role = 'ops';
await getAuth().setCustomUserClaims(user.uid, claims);
console.log(`${flag === '--revoke' ? 'Removed' : 'Granted'} ops role for ${email} (${user.uid}) in ${projectId ?? 'default project'}.`);
