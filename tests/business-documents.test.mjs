import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";

const root = process.cwd();

test("Business document vault uses private tenant-scoped storage and signed downloads", async () => {
  const vault = await readFile(join(root, "src/components/BusinessDocuments.tsx"), "utf8");
  assert.match(vault, /const BUCKET = "business-private"/);
  assert.match(vault, /createSignedUrl\(row\.storage_path, 60/);
  assert.match(vault, /documents\.document\.read/);
  assert.match(vault, /documents\.document\.upload/);
  assert.match(vault, /documents\.document\.approve/);
  assert.match(vault, /MAX_FILE_SIZE = 25 \* 1024 \* 1024/);
  assert.match(vault, /organizationId \+ "\/" \+ id \+ "\/"/);
  assert.doesNotMatch(vault, /getPublicUrl\(/);
});

test("Business workspace exposes Documents only to users with read permission", async () => {
  const workspace = await readFile(join(root, "src/components/BusinessOperationsLive.tsx"), "utf8");
  assert.match(workspace, /"Documents"/);
  assert.match(workspace, /documents\.document\.read/);
  assert.match(workspace, /documents\.document\.upload/);
  assert.match(workspace, /documents\.document\.approve/);
  assert.match(workspace, /<BusinessDocuments organizationId=/);
});

test("Private business document migration enforces tenant RLS and a private bucket", async () => {
  const migration = await readFile(join(root, "supabase/migrations/20261125153000_business_private_documents_reproducible.sql"), "utf8");
  assert.match(migration, /business-private/);
  assert.match(migration, /public = false/);
  assert.match(migration, /enable row level security/i);
  assert.match(migration, /current_organization_id\(\)/);
  assert.match(migration, /documents\.document\.read/);
  assert.match(migration, /documents\.document\.upload/);
});
