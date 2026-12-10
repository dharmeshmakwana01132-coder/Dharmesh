import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function resolvePrivateStorageRoot(env: NodeJS.ProcessEnv = process.env): string {
  const explicitDir = env.STORAGE_DIR?.trim();
  if (explicitDir) {
    return path.resolve(explicitDir);
  }
  if (env.VERCEL || env.AWS_LAMBDA_FUNCTION_NAME) {
    return path.join(os.tmpdir(), 'project-market-storage');
  }
  return path.resolve(process.cwd(), 'storage_private');
}

function getStorageDirs() {
  const root = resolvePrivateStorageRoot();
  return {
    root,
    attachments: path.join(root, 'attachments'),
    deliverables: path.join(root, 'deliverables'),
  };
}

function ensurePrivateDirs() {
  const dirs = getStorageDirs();
  for (const dir of [dirs.root, dirs.attachments, dirs.deliverables]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
  return dirs;
}

export function savePrivateFile(
  bucket: 'attachments' | 'deliverables',
  extension: string,
  buffer: Buffer,
): { storedFilename: string; sha256Hash: string; sizeBytes: number } {
  const dirs = ensurePrivateDirs();
  const safeExt = extension.toLowerCase().replace(/[^a-z0-9.]/g, '');
  const storedFilename = `${crypto.randomUUID()}${safeExt}`;
  const baseDir = bucket === 'attachments' ? dirs.attachments : dirs.deliverables;
  const resolved = path.resolve(baseDir, storedFilename);

  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid storage path confinement check.');
  }

  fs.writeFileSync(resolved, buffer, { mode: 0o600 });
  const sha256Hash = crypto.createHash('sha256').update(buffer).digest('hex');

  return {
    storedFilename,
    sha256Hash,
    sizeBytes: buffer.length,
  };
}

export function resolvePrivateFilePath(
  bucket: 'attachments' | 'deliverables',
  storedFilename: string,
): string {
  const dirs = ensurePrivateDirs();
  const baseDir = bucket === 'attachments' ? dirs.attachments : dirs.deliverables;
  // Strip any directory separators to prevent traversal
  const basename = path.basename(storedFilename);
  const resolved = path.resolve(baseDir, basename);

  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Access denied: path outside confined directory.');
  }
  if (!fs.existsSync(resolved)) {
    throw new Error('File not found in private storage.');
  }
  return resolved;
}

export function deletePrivateFile(
  bucket: 'attachments' | 'deliverables',
  storedFilename: string,
): void {
  const dirs = ensurePrivateDirs();
  const baseDir = bucket === 'attachments' ? dirs.attachments : dirs.deliverables;
  const basename = path.basename(storedFilename);
  const resolved = path.resolve(baseDir, basename);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Access denied: path outside confined directory.');
  }
  if (fs.existsSync(resolved)) {
    fs.unlinkSync(resolved);
  }
}
