import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  files,
  preset,
  skipLarger,
  saveError,
  showInstallBanner,
  sharedSettings,
  isFileShared,
  totalOriginalSize,
  totalCompressedSize,
  saveableFiles,
  canSave,
  allShared,
  nextId,
  updateFile,
  addFiles,
  markShared,
  clearFiles,
} from '../src/store/signals';
import type { FileItem, OutputFormat } from '../src/lib/types';
import type { Preset } from '../src/lib/presets';

const bytes = (n: number): Uint8Array => new Uint8Array(n);

/** Build a completed FileItem whose original is `orig` bytes and output is `out` bytes. */
const completed = (
  id: string,
  orig: number,
  out: number,
  outputFormat: OutputFormat = 'jpeg'
): FileItem => ({
  id,
  file: new File([bytes(orig)], `${id}.jpg`, { type: 'image/jpeg' }),
  outputFormat,
  status: 'completed',
  result: { blob: new Blob([bytes(out)]), width: 10, height: 10, larger: out > orig },
});

const shareAt = (
  ids: string[],
  savedPreset: Preset = preset.value,
  outputFormat: OutputFormat = 'jpeg'
): void => {
  markShared(ids.map((id) => ({ id, preset: savedPreset, outputFormat })));
};

beforeEach(() => {
  files.value = [];
  preset.value = 'standard';
  skipLarger.value = true;
  saveError.value = null;
  showInstallBanner.value = false;
  sharedSettings.value = new Map();
});

describe('nextId', () => {
  it('hands out unique f-prefixed ids', () => {
    const a = nextId();
    const b = nextId();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^f\d+$/);
    expect(b).toMatch(/^f\d+$/);
  });
});

describe('addFiles / updateFile', () => {
  it('appends files and clears any standing save error', () => {
    saveError.value = '前回の保存に失敗';
    addFiles([completed('a', 100, 40)]);
    addFiles([completed('b', 200, 80)]);
    expect(files.value.map((f) => f.id)).toEqual(['a', 'b']);
    expect(saveError.value).toBeNull();
  });

  it('patches only the matching item', () => {
    addFiles([completed('a', 100, 40), completed('b', 200, 80)]);
    updateFile('b', { status: 'error', error: 'boom', result: undefined });
    expect(files.value[0].status).toBe('completed');
    expect(files.value[1].status).toBe('error');
    expect(files.value[1].error).toBe('boom');
    expect(files.value[1].result).toBeUndefined();
  });
});

describe('totals', () => {
  it('sums original sizes across all files', () => {
    addFiles([completed('a', 100, 40), completed('b', 200, 50)]);
    expect(totalOriginalSize.value).toBe(300);
  });

  it('counts the compressed size for shrunk files', () => {
    addFiles([completed('a', 100, 40), completed('b', 200, 50)]);
    expect(totalCompressedSize.value).toBe(90);
  });

  it('counts the original (not the bloated re-encode) when skipLarger is on and a file grew', () => {
    addFiles([completed('small', 100, 40), completed('grew', 100, 180)]);
    expect(totalCompressedSize.value).toBe(40 + 100);
  });

  it('counts the larger blob when skipLarger is off', () => {
    skipLarger.value = false;
    addFiles([completed('small', 100, 40), completed('grew', 100, 180)]);
    expect(totalCompressedSize.value).toBe(40 + 180);
  });

  it('ignores files that are not completed', () => {
    addFiles([completed('a', 100, 40)]);
    updateFile('a', { status: 'processing', result: undefined });
    expect(totalCompressedSize.value).toBe(0);
  });
});

describe('saveableFiles / canSave', () => {
  it('excludes grew-files while skipLarger is on, includes them when off', () => {
    addFiles([completed('small', 100, 40), completed('grew', 100, 180)]);
    expect(saveableFiles.value.map((f) => f.id)).toEqual(['small']);
    expect(canSave.value).toBe(true);

    skipLarger.value = false;
    expect(saveableFiles.value.map((f) => f.id)).toEqual(['small', 'grew']);
  });

  it('canSave is false when every file grew and skipLarger is on', () => {
    addFiles([completed('grew1', 100, 150), completed('grew2', 100, 200)]);
    expect(saveableFiles.value).toHaveLength(0);
    expect(canSave.value).toBe(false);
  });

  it('excludes errored / in-progress files', () => {
    addFiles([completed('a', 100, 40), completed('b', 100, 40)]);
    updateFile('b', { status: 'error', result: undefined });
    expect(saveableFiles.value.map((f) => f.id)).toEqual(['a']);
  });

  it('excludes files whose current settings match sharedSettings (streaming share)', () => {
    addFiles([completed('a', 100, 40), completed('b', 100, 40), completed('c', 100, 40)]);
    expect(saveableFiles.value.map((f) => f.id)).toEqual(['a', 'b', 'c']);
    shareAt(['a', 'c']);
    expect(saveableFiles.value.map((f) => f.id)).toEqual(['b']);
    expect(canSave.value).toBe(true);
  });

  it('canSave becomes false when every saveable file has been marked shared', () => {
    addFiles([completed('a', 100, 40), completed('b', 100, 40)]);
    shareAt(['a', 'b']);
    expect(saveableFiles.value).toHaveLength(0);
    expect(canSave.value).toBe(false);
  });
});

describe('markShared / sharedSettings / isFileShared', () => {
  it('is a no-op on an empty array (no signal update, no allocation)', () => {
    const before = sharedSettings.value;
    markShared([]);
    expect(sharedSettings.value).toBe(before);
  });

  it('records preset + outputFormat via new Map re-assignment', () => {
    const before = sharedSettings.value;
    markShared([{ id: 'a', preset: 'standard', outputFormat: 'jpeg' }]);
    expect(sharedSettings.value.get('a')).toEqual({ preset: 'standard', outputFormat: 'jpeg' });
    expect(sharedSettings.value).not.toBe(before);
  });

  it('overwrites a file record when saved again under new settings while keeping others', () => {
    markShared([
      { id: 'a', preset: 'standard', outputFormat: 'jpeg' },
      { id: 'b', preset: 'standard', outputFormat: 'webp' },
    ]);
    markShared([{ id: 'a', preset: 'max', outputFormat: 'webp' }]);
    expect(sharedSettings.value.get('a')).toEqual({ preset: 'max', outputFormat: 'webp' });
    expect(sharedSettings.value.get('b')).toEqual({ preset: 'standard', outputFormat: 'webp' });
  });

  it('unmarks when preset changes and restores when preset reverts', () => {
    addFiles([completed('a', 100, 40, 'jpeg')]);
    shareAt(['a'], 'standard', 'jpeg');
    expect(isFileShared(files.value[0])).toBe(true);
    expect(saveableFiles.value).toHaveLength(0);

    preset.value = 'max';
    expect(isFileShared(files.value[0])).toBe(false);
    expect(saveableFiles.value.map((f) => f.id)).toEqual(['a']);
    expect(allShared.value).toBe(false);

    preset.value = 'standard';
    expect(isFileShared(files.value[0])).toBe(true);
    expect(saveableFiles.value).toHaveLength(0);
    expect(allShared.value).toBe(true);
  });

  it('unmarks when per-row outputFormat changes and restores when outputFormat reverts', () => {
    addFiles([completed('a', 100, 40, 'jpeg'), completed('b', 100, 40, 'webp')]);
    markShared([
      { id: 'a', preset: 'standard', outputFormat: 'jpeg' },
      { id: 'b', preset: 'standard', outputFormat: 'webp' },
    ]);
    expect(allShared.value).toBe(true);

    updateFile('a', { outputFormat: 'webp' });
    expect(isFileShared(files.value[0])).toBe(false);
    expect(isFileShared(files.value[1])).toBe(true);
    expect(saveableFiles.value.map((f) => f.id)).toEqual(['a']);
    expect(allShared.value).toBe(false);

    updateFile('a', { outputFormat: 'jpeg' });
    expect(isFileShared(files.value[0])).toBe(true);
    expect(saveableFiles.value).toHaveLength(0);
    expect(allShared.value).toBe(true);
  });

  it('requires BOTH preset and outputFormat to match when both were changed', () => {
    addFiles([completed('a', 100, 40, 'jpeg')]);
    shareAt(['a'], 'standard', 'jpeg');

    preset.value = 'max';
    updateFile('a', { outputFormat: 'webp' });
    expect(isFileShared(files.value[0])).toBe(false);

    // Reverting only preset is not enough.
    preset.value = 'standard';
    expect(isFileShared(files.value[0])).toBe(false);

    // Reverting only outputFormat is not enough.
    preset.value = 'max';
    updateFile('a', { outputFormat: 'jpeg' });
    expect(isFileShared(files.value[0])).toBe(false);

    // Reverting both restores saved state.
    preset.value = 'standard';
    expect(isFileShared(files.value[0])).toBe(true);
  });

  it('isFileShared is false while a row is not completed', () => {
    addFiles([completed('a', 100, 40, 'jpeg')]);
    shareAt(['a'], 'standard', 'jpeg');
    updateFile('a', { status: 'processing', result: undefined });
    expect(isFileShared(files.value[0])).toBe(false);
  });

  it('REGRESSION: .set() does NOT trigger reactivity — must use markShared() instead', () => {
    addFiles([completed('a', 100, 40)]);
    expect(saveableFiles.value).toHaveLength(1);

    // Anti-pattern: direct Map mutation keeps reference equality.
    sharedSettings.value.set('a', { preset: 'standard', outputFormat: 'jpeg' });
    expect(sharedSettings.value.has('a')).toBe(true);
    expect(saveableFiles.value).toHaveLength(1); // computed is STALE

    markShared([]);
    expect(saveableFiles.value).toHaveLength(1); // still stale

    markShared([{ id: 'a', preset: 'standard', outputFormat: 'jpeg' }]);
    expect(saveableFiles.value).toHaveLength(0);
  });
});

describe('allShared', () => {
  it('is false when sharedSettings is empty', () => {
    addFiles([completed('a', 100, 40)]);
    expect(allShared.value).toBe(false);
  });

  it('is false when files is empty', () => {
    expect(allShared.value).toBe(false);
  });

  it('is true when every saveable file has been shared at current settings', () => {
    addFiles([completed('a', 100, 40), completed('b', 100, 40)]);
    shareAt(['a', 'b']);
    expect(allShared.value).toBe(true);
  });

  it('treats grew + skipLarger files as already accounted for (not a blocker)', () => {
    addFiles([completed('a', 100, 40), completed('grew', 100, 200)]);
    shareAt(['a']);
    expect(allShared.value).toBe(true);
  });

  it('is false when preset change causes the only previously-saved row to grow (zero rows currently saved)', () => {
    addFiles([completed('a', 100, 40)]);
    shareAt(['a'], 'standard', 'jpeg');
    expect(allShared.value).toBe(true);

    preset.value = 'high';
    updateFile('a', {
      result: { blob: new Blob([bytes(150)]), width: 10, height: 10, larger: true },
    });
    expect(isFileShared(files.value[0])).toBe(false);
    expect(allShared.value).toBe(false);
  });

  it('treats errored files as accounted for (errors do not block "all shared")', () => {
    addFiles([completed('a', 100, 40), completed('bad', 100, 40)]);
    updateFile('bad', { status: 'error', result: undefined });
    shareAt(['a']);
    expect(allShared.value).toBe(true);
  });

  it('is false when a file is still processing', () => {
    addFiles([completed('a', 100, 40), completed('b', 100, 40)]);
    updateFile('b', { status: 'processing', result: undefined });
    shareAt(['a']);
    expect(allShared.value).toBe(false);
  });
});

describe('thumbUrl lifecycle (object URL revocation)', () => {
  const revoke = vi.fn();
  beforeEach(() => {
    revoke.mockClear();
    (URL as unknown as { revokeObjectURL: (url: string) => void }).revokeObjectURL =
      revoke;
  });

  it('updateFile revokes the previous thumbUrl when replacing it', () => {
    addFiles([{ ...completed('a', 100, 40), thumbUrl: 'blob:old' }]);
    updateFile('a', { thumbUrl: 'blob:new' });
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:old');
    expect(files.value[0].thumbUrl).toBe('blob:new');
  });

  it('updateFile does not revoke when the patch leaves thumbUrl untouched', () => {
    addFiles([{ ...completed('a', 100, 40), thumbUrl: 'blob:keep' }]);
    updateFile('a', { status: 'processing', result: undefined });
    expect(revoke).not.toHaveBeenCalled();
    expect(files.value[0].thumbUrl).toBe('blob:keep');
  });

  it('updateFile does not revoke when re-assigning the same thumbUrl', () => {
    addFiles([{ ...completed('a', 100, 40), thumbUrl: 'blob:same' }]);
    updateFile('a', { thumbUrl: 'blob:same' });
    expect(revoke).not.toHaveBeenCalled();
  });

  it('clearFiles revokes every thumbUrl and resets files, sharedSettings, and saveError', () => {
    addFiles([
      { ...completed('a', 100, 40), thumbUrl: 'blob:a' },
      completed('b', 100, 40),
    ]);
    shareAt(['a']);
    saveError.value = '前回の保存に失敗';

    clearFiles();

    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:a');
    expect(files.value).toEqual([]);
    expect(sharedSettings.value.size).toBe(0);
    expect(saveError.value).toBeNull();
  });
});
