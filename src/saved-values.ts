/**
 * The file `update` writes before changing posts: the values each one had, so that
 * `update --restore` can put them back.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { parseTarget, type Platform } from './manifest.js';
import type { EditableField, EditableValues } from './diff.js';
import { errMsg } from './format.js';

export interface SavedPost {
  item:    string;
  target:  string;
  videoId: string;
  values:  EditableValues;
}

const KIND = 'spoolcast-before-update';
const VERSION = 1;

const FIELDS: Record<Platform, readonly EditableField[]> = {
  youtube:  ['publishAt', 'title', 'description', 'tags'],
  facebook: ['publishAt', 'description'],
};

/**
 * Write a new `before-update-<time>.json` in `dir`, never replacing an earlier one,
 * and return its path.
 * @throws If it cannot be written, or `readSaved` would refuse it. No file is left.
 */
export async function savePosts(dir: string, posts: SavedPost[], now: Date): Promise<string> {
  const body = JSON.stringify({ kind: KIND, version: VERSION, savedAt: now.toISOString(), posts }, null, 2) + '\n';
  const file = await reserve(dir, `before-update-${now.toISOString().replace(/:/g, '-')}`);
  const tmp = `${file}.tmp`;
  try {
    await fs.writeFile(tmp, body, 'utf8');
    await fs.rename(tmp, file);
    // What a restore would refuse is not a way back.
    await readSaved(file);
  } catch (err) {
    await Promise.all([tmp, file].map((made) => fs.rm(made, { force: true })));
    throw err;
  }
  return file;
}

/** Create an empty file under a name nothing else holds. */
async function reserve(dir: string, stem: string): Promise<string> {
  for (let n = 1; ; n++) {
    const file = path.join(dir, `${stem}${n === 1 ? '' : `-${n}`}.json`);
    try {
      await (await fs.open(file, 'wx')).close();
      return file;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
  }
}

/**
 * Read a saved file.
 * @throws If it is not whole and exactly the shape `savePosts` writes. Nothing of
 *         a file with one bad entry is used.
 */
export async function readSaved(file: string): Promise<SavedPost[]> {
  const refuse = (why: string): never => {
    throw new Error(`Not a saved file of update, nothing was done: ${file}: ${why}`);
  };
  let parsed: unknown;
  try {
    parsed = JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (err) {
    return refuse(errMsg(err));
  }
  if (!isObject(parsed) || parsed['kind'] !== KIND || parsed['version'] !== VERSION) {
    return refuse(`expected "kind": "${KIND}" and "version": ${VERSION}`);
  }
  const posts = parsed['posts'];
  if (!Array.isArray(posts) || posts.length === 0) return refuse('"posts" must be a non-empty list');

  const seen = new Set<string>();
  return posts.map((post: unknown, i) => {
    const bad = (why: string): never => refuse(`post ${i + 1}: ${why}`);
    if (!isObject(post)) return bad('not an object');
    const { item, target, videoId, values } = post;
    if (typeof item !== 'string' || !item) return bad('"item" is missing');
    if (typeof target !== 'string') return bad('"target" is missing');
    // The id becomes part of a request path.
    if (typeof videoId !== 'string' || !/^[\w-]+$/.test(videoId)) return bad('"videoId" is not a video id');
    let platform: Platform;
    try {
      platform = parseTarget(target).platform;
    } catch (err) {
      return bad(errMsg(err));
    }
    if (seen.has(`${target} ${videoId}`)) return bad(`the same video and target appear twice (${item} ${target})`);
    seen.add(`${target} ${videoId}`);
    if (!isObject(values) || Object.keys(values).length === 0) return bad('"values" is empty or missing');
    for (const [field, value] of Object.entries(values)) {
      if (!(FIELDS[platform] as readonly string[]).includes(field)) return bad(`"${field}" cannot be restored on ${platform}`);
      if (!isValue(field as EditableField, value)) return bad(`"${field}" has the wrong form`);
    }
    return { item, target, videoId, values: values as EditableValues };
  });
}

function isValue(field: EditableField, value: unknown): boolean {
  if (field === 'tags') return Array.isArray(value) && value.every((tag) => typeof tag === 'string');
  if (typeof value !== 'string') return false;
  if (field === 'description') return true;
  if (field === 'title') return value.trim() !== '';
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(value)
    && !Number.isNaN(Date.parse(value));
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
