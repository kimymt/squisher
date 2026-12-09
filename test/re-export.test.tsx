import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, within, fireEvent, cleanup } from '@testing-library/preact';
import type { Preset } from '../src/lib/presets';
import type { OutputFormat } from '../src/lib/types';

vi.mock('../src/lib/compress', () => ({
  compressImage: vi.fn(
    async (_file: File, opts: { preset: Preset; outputFormat: OutputFormat }) => {
      const base = { high: 80, standard: 50, max: 20 }[opts.preset];
      const size = opts.outputFormat === 'webp' ? base - 5 : base;
      return {
        ok: true as const,
        value: {
          blob: new Blob([new Uint8Array(size)]),
          width: 10,
          height: 10,
          larger: false,
        },
      };
    }
  ),
}));

vi.mock('../src/lib/thumbnail', () => ({
  generateThumbnail: vi.fn(async () => null),
}));

const checkWebpEncoding = vi.fn(async () => true);
vi.mock('../src/lib/webp-support', async () => {
  const { signal } = await import('@preact/signals');
  return {
    webpSupported: signal<boolean | null>(true),
    checkWebpEncoding: () => checkWebpEncoding(),
  };
});

const shareFilesMock = vi.fn<
  (files: File[]) => Promise<{ outcome: 'shared' | 'cancelled' | 'failed' | 'unsupported'; error?: string }>
>();
const downloadFilesMock = vi.fn<(files: File[]) => Promise<void>>(async () => {});
const isShareSupportedMock = vi.fn(() => true);

vi.mock('../src/lib/share', () => ({
  isShareSupported: () => isShareSupportedMock(),
  shareFiles: (outFiles: File[]) => shareFilesMock(outFiles),
  downloadFiles: (outFiles: File[]) => downloadFilesMock(outFiles),
}));

import { App, handleFiles, handleSave, changePreset, changeOutputFormat } from '../src/app';
import {
  files,
  preset,
  skipLarger,
  saveError,
  showInstallBanner,
  sharedSettings,
} from '../src/store/signals';

const makeFileList = (...names: string[]): FileList =>
  names.map(
    (name) => new File([new Uint8Array(1000)], name, { type: 'image/jpeg' })
  ) as unknown as FileList;

beforeEach(() => {
  files.value = [];
  preset.value = 'standard';
  skipLarger.value = true;
  saveError.value = null;
  showInstallBanner.value = false;
  sharedSettings.value = new Map();
  shareFilesMock.mockReset().mockResolvedValue({ outcome: 'shared' });
  downloadFilesMock.mockReset().mockResolvedValue();
  isShareSupportedMock.mockReset().mockReturnValue(true);
});
afterEach(cleanup);

describe('Re-export and clear flow (<App>)', () => {
  it('save -> change preset -> badge gone & saveable -> revert preset -> badge back & bottom save does NOT save again', async () => {
    render(<App />);
    await handleFiles(makeFileList('photo.jpg'));

    expect(screen.getByRole('button', { name: '写真に保存(1)' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'クリア' })).toBeNull();

    // Save at standard + jpeg.
    await handleSave();
    expect(shareFilesMock).toHaveBeenCalledTimes(1);
    expect(shareFilesMock.mock.calls[0][0].map((f) => f.name)).toEqual(['photo-squished.jpg']);
    expect(screen.getByRole('status', { name: '保存済' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '全て保存済み' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'クリア' })).toBeEnabled();

    // Change preset to max -> badge disappears, SaveBar returns to 写真に保存(1), クリア hides.
    await changePreset('max');
    expect(screen.queryByRole('status', { name: '保存済' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'クリア' })).toBeNull();
    expect(screen.getByRole('button', { name: '写真に保存(1)' })).toBeEnabled();

    // Revert preset to standard -> badge returns, button disables as 全て保存済み, and handleSave does NOT re-save.
    await changePreset('standard');
    expect(screen.getByRole('status', { name: '保存済' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '全て保存済み' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'クリア' })).toBeEnabled();

    await handleSave();
    expect(shareFilesMock).toHaveBeenCalledTimes(1);
  });

  it('HARD REQUIREMENT: reverted row is excluded when bottom save exports other unsaved rows', async () => {
    render(<App />);
    await handleFiles(makeFileList('first.jpg', 'second.jpg'));
    const [firstId, secondId] = files.value.map((f) => f.id);

    // Save both at standard + jpeg.
    await handleSave();
    expect(shareFilesMock).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole('status', { name: '保存済' })).toHaveLength(2);

    // Change both via preset -> max, then switch second.jpg to WebP, then revert preset -> standard.
    // Result: first.jpg is back at (standard, jpeg) -> 保存済 returns!
    //         second.jpg is at (standard, webp) -> unsaved!
    await changePreset('max');
    await changeOutputFormat(secondId, 'webp');
    await changePreset('standard');

    expect(files.value.find((f) => f.id === firstId)?.outputFormat).toBe('jpeg');
    expect(screen.getAllByRole('status', { name: '保存済' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'クリア' })).toBeNull();
    expect(screen.getByRole('button', { name: '写真に保存(1)' })).toBeEnabled();

    // Bottom save MUST export ONLY second.jpg, NEVER first.jpg.
    await handleSave();
    expect(shareFilesMock).toHaveBeenCalledTimes(2);
    expect(shareFilesMock.mock.calls[1][0].map((f) => f.name)).toEqual(['second-squished.webp']);
    expect(screen.getAllByRole('status', { name: '保存済' })).toHaveLength(2);
    expect(screen.getByRole('button', { name: '全て保存済み' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'クリア' })).toBeEnabled();
  });

  it('per-row format jpeg -> webp -> jpeg hides then restores badge without re-saving', async () => {
    render(<App />);
    await handleFiles(makeFileList('row.jpg'));
    const id = files.value[0].id;

    await handleSave();
    expect(screen.getByRole('status', { name: '保存済' })).toBeInTheDocument();

    await changeOutputFormat(id, 'webp');
    expect(screen.queryByRole('status', { name: '保存済' })).toBeNull();
    expect(screen.getByRole('button', { name: '写真に保存(1)' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'クリア' })).toBeNull();

    await changeOutputFormat(id, 'jpeg');
    expect(screen.getByRole('status', { name: '保存済' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '全て保存済み' })).toBeDisabled();

    await handleSave();
    expect(shareFilesMock).toHaveBeenCalledTimes(1);
  });

  it('changing both preset and format requires reverting both; saving under changed settings records the new combination', async () => {
    render(<App />);
    await handleFiles(makeFileList('combo.jpg'));
    const id = files.value[0].id;

    // Initial save at (standard, jpeg).
    await handleSave();
    expect(shareFilesMock).toHaveBeenCalledTimes(1);

    // Change both: (max, webp).
    await changePreset('max');
    await changeOutputFormat(id, 'webp');
    expect(screen.queryByRole('status', { name: '保存済' })).toBeNull();

    // Revert only preset -> (standard, webp): still unsaved.
    await changePreset('standard');
    expect(screen.queryByRole('status', { name: '保存済' })).toBeNull();
    expect(screen.getByRole('button', { name: '写真に保存(1)' })).toBeEnabled();

    // Switch back to (max, webp) and test cancelled share -> must NOT overwrite (standard, jpeg).
    await changePreset('max');
    shareFilesMock.mockResolvedValueOnce({ outcome: 'cancelled' });
    await handleSave();
    expect(screen.queryByRole('status', { name: '保存済' })).toBeNull();
    expect(sharedSettings.value.get(id)).toEqual({ preset: 'standard', outputFormat: 'jpeg' });

    // Now actually save at (max, webp) -> becomes the new saved combination.
    shareFilesMock.mockResolvedValueOnce({ outcome: 'shared' });
    await handleSave();
    expect(sharedSettings.value.get(id)).toEqual({ preset: 'max', outputFormat: 'webp' });
    expect(screen.getByRole('status', { name: '保存済' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '全て保存済み' })).toBeDisabled();

    // Returning to old (standard, jpeg) now treats the row as unsaved!
    await changePreset('standard');
    await changeOutputFormat(id, 'jpeg');
    expect(screen.queryByRole('status', { name: '保存済' })).toBeNull();
    expect(screen.getByRole('button', { name: '写真に保存(1)' })).toBeEnabled();

    // Returning to new (max, webp) restores 保存済!
    await changePreset('max');
    await changeOutputFormat(id, 'webp');
    expect(screen.getByRole('status', { name: '保存済' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '全て保存済み' })).toBeDisabled();
  });

  it('confirming クリア clears list and recorded settings and returns to the initial EmptyCard screen', async () => {
    isShareSupportedMock.mockReturnValue(false); // exercise download fallback path too
    render(<App />);
    await handleFiles(makeFileList('done.jpg'));

    await handleSave();
    expect(downloadFilesMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'クリア' })).toBeInTheDocument();
    expect(document.querySelector('.empty-card')).toBeNull();

    // Cancel keeps the list.
    fireEvent.click(screen.getByRole('button', { name: 'クリア' }));
    fireEvent.click(
      within(screen.getByRole('dialog', { name: '一覧をクリアしますか？' })).getByRole('button', {
        name: 'キャンセル',
      })
    );
    expect(files.value).toHaveLength(1);
    expect(document.querySelector('.empty-card')).toBeNull();

    // Confirm clears everything and returns to initial screen.
    fireEvent.click(screen.getByRole('button', { name: 'クリア' }));
    fireEvent.click(
      within(screen.getByRole('dialog', { name: '一覧をクリアしますか？' })).getByRole('button', {
        name: 'クリア',
      })
    );
    expect(files.value).toEqual([]);
    expect(sharedSettings.value.size).toBe(0);
    expect(document.querySelector('.empty-card')).not.toBeNull();
    expect(screen.getByText('写真を選択')).toBeInTheDocument();
  });
});
