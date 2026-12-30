// ═══════════════════════════════════════════════════════════════════════════
// MAKOS mars/filesystem.ts — Restricted workspace filesystem (Action Plane).
// the action-plane DNA: every file operation is JAILED inside the per-workspace Mars
// root. Path traversal is structurally impossible (resolved prefix check).
// Includes the intelligent File Organizer (the action-plane "file organization") that
// categorizes files by extension/keyword into a sorted taxonomy.
// ═══════════════════════════════════════════════════════════════════════════

import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { getMakosConfig } from '../core/config';
import type { FileEntry } from '../core/types';

const ROOT = getMakosConfig().mars.workspaceRoot;

/** Resolve a user-supplied path inside the jail; throws on escape attempts. */
export function resolveInJail(userPath: string): string {
  const normalized = path.normalize(userPath).replace(/^[/\\]+/, '');
  const resolved = path.resolve(ROOT, normalized);
  if (!resolved.startsWith(path.resolve(ROOT))) {
    throw new Error(`Path escapes the Mars workspace jail: ${userPath}`);
  }
  return resolved;
}

async function ensureRoot(): Promise<void> {
  await fs.mkdir(path.resolve(ROOT), { recursive: true });
}

export type FileOp = 'read' | 'write' | 'append' | 'delete' | 'move' | 'copy' | 'mkdir' | 'list' | 'stat';

export interface FileOperationResult {
  op: FileOp;
  path: string;
  ok: boolean;
  content?: string;
  entries?: FileEntry[];
  sizeBytes?: number;
  error?: string;
}

const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5MB per file inside the jail

export async function fileOperation(
  op: FileOp,
  userPath: string,
  content?: string,
  destination?: string
): Promise<FileOperationResult> {
  await ensureRoot();
  const abs = resolveInJail(userPath);
  const rel = path.relative(path.resolve(ROOT), abs);
  try {
    switch (op) {
      case 'list': {
        const entries = await listFiles(userPath);
        return { op, path: rel, ok: true, entries };
      }
      case 'read': {
        const stat = await fs.stat(abs);
        if (stat.size > MAX_FILE_BYTES) throw new Error('File too large to read (5MB cap).');
        const text = await fs.readFile(abs, 'utf-8');
        return { op, path: rel, ok: true, content: text, sizeBytes: stat.size };
      }
      case 'write': {
        if (content === undefined) throw new Error('write requires content.');
        if (content.length > MAX_FILE_BYTES) throw new Error('Content exceeds 5MB cap.');
        await fs.mkdir(path.dirname(abs), { recursive: true });
        await fs.writeFile(abs, content, 'utf-8');
        return { op, path: rel, ok: true, sizeBytes: Buffer.byteLength(content) };
      }
      case 'append': {
        await fs.mkdir(path.dirname(abs), { recursive: true });
        await fs.appendFile(abs, content ?? '', 'utf-8');
        return { op, path: rel, ok: true };
      }
      case 'delete': {
        await fs.rm(abs, { recursive: false, force: true });
        return { op, path: rel, ok: true };
      }
      case 'move':
      case 'copy': {
        if (!destination) throw new Error(`${op} requires a destination.`);
        const destAbs = resolveInJail(destination);
        await fs.mkdir(path.dirname(destAbs), { recursive: true });
        if (op === 'move') await fs.rename(abs, destAbs);
        else await fs.copyFile(abs, destAbs);
        return {
          op,
          path: rel,
          ok: true,
        };
      }
      case 'mkdir': {
        await fs.mkdir(abs, { recursive: true });
        return { op, path: rel, ok: true };
      }
      case 'stat': {
        const stat = await fs.stat(abs);
        return {
          op,
          path: rel,
          ok: true,
          sizeBytes: stat.size,
          entries: [
            {
              name: path.basename(abs),
              path: rel,
              type: stat.isDirectory() ? 'directory' : 'file',
              size: stat.size,
              modifiedAt: stat.mtime.toISOString(),
            },
          ],
        };
      }
    }
  } catch (err) {
    return {
      op,
      path: rel,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** List a directory (recursive=false) as FileEntry records with categories. */
export async function listFiles(userPath = '/'): Promise<FileEntry[]> {
  await ensureRoot();
  const abs = resolveInJail(userPath);
  const dirents = await fs.readdir(abs, { withFileTypes: true });
  const entries: FileEntry[] = [];
  for (const dirent of dirents) {
    const childAbs = path.join(abs, dirent.name);
    const rel = path.relative(path.resolve(ROOT), childAbs);
    if (dirent.isDirectory()) {
      entries.push({
        name: dirent.name,
        path: rel,
        type: 'directory',
        size: 0,
        modifiedAt: (await fs.stat(childAbs)).mtime.toISOString(),
      });
    } else {
      const stat = await fs.stat(childAbs);
      entries.push({
        name: dirent.name,
        path: rel,
        type: 'file',
        size: stat.size,
        modifiedAt: stat.mtime.toISOString(),
        category: categorize(dirent.name),
      });
    }
  }
  return entries.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

/** the action plane-style taxonomy for the intelligent organizer. */
export function categorize(filename: string): string {
  const ext = (filename.split('.').pop() ?? '').toLowerCase();
  const base = filename.toLowerCase();
  if (['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'bmp'].includes(ext)) return 'images';
  if (['pdf'].includes(ext)) return 'documents';
  if (['doc', 'docx', 'md', 'txt', 'rtf', 'odt'].includes(ext)) return 'documents';
  if (['xls', 'xlsx', 'csv', 'tsv'].includes(ext)) return 'spreadsheets';
  if (['json', 'xml', 'yaml', 'yml', 'toml', 'ini', 'env'].includes(ext)) return 'data';
  if (['zip', 'tar', 'gz', 'rar', '7z'].includes(ext)) return 'archives';
  if (['js', 'ts', 'tsx', 'jsx', 'py', 'rb', 'go', 'rs', 'java', 'c', 'cpp', 'sh', 'sql'].includes(ext)) return 'code';
  if (['mp3', 'wav', 'ogg', 'flac'].includes(ext)) return 'audio';
  if (['mp4', 'mkv', 'mov', 'avi', 'webm'].includes(ext)) return 'video';
  if (base.startsWith('report') || base.includes('summary')) return 'reports';
  if (base.includes('invoice') || base.includes('receipt')) return 'finance';
  return 'misc';
}

export interface OrganizeResult {
  moved: Array<{ from: string; to: string }>;
  createdFolders: string[];
  strategy: string;
}

/**
 * The intelligent file organizer — the action-plane flagship. Sorts loose files in a
 * folder into a category taxonomy (documents/, spreadsheets/, code/ …),
 * never overwriting existing files (collision → numeric suffix).
 */
export async function organizeFolder(userPath = '/'): Promise<OrganizeResult> {
  await ensureRoot();
  const abs = resolveInJail(userPath);
  const entries = await listFiles(userPath);
  const files = entries.filter((e) => e.type === 'file');
  const moved: Array<{ from: string; to: string }> = [];
  const createdFolders = new Set<string>();

  for (const file of files) {
    const category = categorize(file.name);
    const targetDir = path.join(abs, category);
    if (!createdFolders.has(category)) {
      await fs.mkdir(targetDir, { recursive: true });
      createdFolders.add(category);
    }
    let target = path.join(targetDir, file.name);
    let counter = 1;
    while (fsSync.existsSync(target)) {
      const parsed = path.parse(file.name);
      target = path.join(targetDir, `${parsed.name} (${counter})${parsed.ext}`);
      counter++;
    }
    await fs.rename(path.join(abs, file.name), target);
    moved.push({
      from: file.path,
      to: path.relative(path.resolve(ROOT), target),
    });
  }

  return {
    moved,
    createdFolders: [...createdFolders],
    strategy: 'extension+keyword-taxonomy',
  };
}
