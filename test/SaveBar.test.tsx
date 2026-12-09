import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, within, fireEvent, cleanup } from '@testing-library/preact';

const handleSave = vi.fn();
vi.mock('../src/app', () => ({
  handleSave: (...args: unknown[]) => handleSave(...args),
}));

import { SaveBar } from '../src/components/SaveBar';
import {
  files,
  preset,
  skipLarger,
  saveError,
  sharedSettings,
  markShared,
} from '../src/store/signals';
import type { FileItem } from '../src/lib/types';

const completed = (id: string, orig: number, out: number): FileItem => ({
  id,
  file: new File([new Uint8Array(orig)], `${id}.jpg`, { type: 'image/jpeg' }),
  outputFormat: 'jpeg',
  status: 'completed',
  result: { blob: new Blob([new Uint8Array(out)]), width: 10, height: 10, larger: out > orig },
});

const processing = (id: string): FileItem => ({
  id,
  file: new File([new Uint8Array(100)], `${id}.jpg`, { type: 'image/jpeg' }),
  outputFormat: 'jpeg',
  status: 'processing',
});

const shareJpegAtStandard = (...ids: string[]): void => {
  markShared(ids.map((id) => ({ id, preset: 'standard', outputFormat: 'jpeg' })));
};

beforeEach(() => {
  files.value = [];
  preset.value = 'standard';
  skipLarger.value = true;
  saveError.value = null;
  sharedSettings.value = new Map();
  handleSave.mockClear();
});
afterEach(cleanup);

describe('<SaveBar>', () => {
  it('shows zeroed totals and a disabled save button when nothing is saveable', () => {
    render(<SaveBar />);
    expect(screen.getByLabelText('合計サイズ')).toHaveTextContent('0 → 0 B');
    const btn = screen.getByRole('button', { name: /写真に保存/ });
    expect(btn).toBeDisabled();
    expect(btn).toHaveTextContent('写真に保存(0)');
    expect(screen.queryByRole('button', { name: 'クリア' })).toBeNull();
  });

  it('counts saveable files and sums the totals', () => {
    files.value = [completed('a', 100, 40), completed('b', 200, 50)];
    render(<SaveBar />);
    expect(screen.getByLabelText('合計サイズ')).toHaveTextContent('300 → 90 B');
    const btn = screen.getByRole('button', { name: /写真に保存/ });
    expect(btn).not.toBeDisabled();
    expect(btn).toHaveTextContent('写真に保存(2)');
    expect(screen.queryByRole('button', { name: 'クリア' })).toBeNull();
  });

  it('skipLarger toggle excludes/includes grew files and the total follows', () => {
    files.value = [completed('small', 100, 40), completed('grew', 100, 180)];
    render(<SaveBar />);
    expect(screen.getByRole('button', { name: /写真に保存/ })).toHaveTextContent('写真に保存(1)');
    expect(screen.getByLabelText('合計サイズ')).toHaveTextContent('200 → 140 B');

    fireEvent.click(screen.getByRole('checkbox'));
    expect(skipLarger.value).toBe(false);
    expect(screen.getByRole('button', { name: /写真に保存/ })).toHaveTextContent('写真に保存(2)');
  });

  it('renders the inline save error when set, and clicking save calls handleSave', () => {
    files.value = [completed('a', 100, 40)];
    saveError.value = '共有に失敗しました。ダウンロードを試みます。';
    render(<SaveBar />);
    expect(screen.getByText('共有に失敗しました。ダウンロードを試みます。')).toHaveClass('save-error');

    fireEvent.click(screen.getByRole('button', { name: /写真に保存/ }));
    expect(handleSave).toHaveBeenCalledOnce();
  });
});

describe('<SaveBar> streaming state matrix', () => {
  it('STATE 0/N/0: disabled "写真に保存(0)" + "N 件処理中" caption, no クリア', () => {
    files.value = [processing('a'), processing('b')];
    render(<SaveBar />);
    expect(screen.getByRole('button')).toBeDisabled();
    expect(screen.getByRole('button')).toHaveTextContent('写真に保存(0)');
    expect(screen.queryByRole('button', { name: 'クリア' })).toBeNull();
    const caption = screen.getByText('2 件処理中');
    expect(caption).toHaveAttribute('aria-live', 'polite');
  });

  it('STATE M/N/0: enable "写真に保存(M)" + "他 N 件処理中" caption, no クリア', () => {
    files.value = [completed('a', 100, 40), processing('b'), processing('c')];
    render(<SaveBar />);
    const btn = screen.getByRole('button');
    expect(btn).not.toBeDisabled();
    expect(btn).toHaveTextContent('写真に保存(1)');
    expect(screen.queryByRole('button', { name: 'クリア' })).toBeNull();
    expect(screen.getByText('他 2 件処理中')).toHaveAttribute('aria-live', 'polite');
  });

  it('STATE N/0/0: enable "写真に保存(N)" no caption, no クリア', () => {
    files.value = [completed('a', 100, 40), completed('b', 100, 40)];
    render(<SaveBar />);
    expect(screen.getByRole('button')).toHaveTextContent('写真に保存(2)');
    expect(screen.queryByText(/処理中/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'クリア' })).toBeNull();
  });

  it('STATE M/0/K (partial save): enable "(M)", hides クリア', () => {
    files.value = [completed('a', 100, 40), completed('b', 100, 40), completed('c', 100, 40)];
    shareJpegAtStandard('a');
    render(<SaveBar />);
    const btn = screen.getByRole('button');
    expect(btn).not.toBeDisabled();
    expect(btn).toHaveTextContent('写真に保存(2)');
    expect(screen.queryByRole('button', { name: 'クリア' })).toBeNull();
    expect(screen.queryByText(/処理中/)).toBeNull();
    expect(screen.queryByText(/全て保存済み/)).toBeNull();
  });

  it('STATE 0/0/N (all shared): shows クリア + disabled "全て保存済み", and hides クリア again if settings change', () => {
    files.value = [completed('a', 100, 40), completed('b', 100, 40)];
    shareJpegAtStandard('a', 'b');
    const { rerender } = render(<SaveBar />);

    const clearBtn = screen.getByRole('button', { name: 'クリア' });
    expect(clearBtn).not.toBeDisabled();

    const saveBtn = screen.getByRole('button', { name: '全て保存済み' });
    expect(saveBtn).toBeDisabled();
    expect(saveBtn).toHaveAttribute('aria-disabled', 'true');
    expect(screen.queryByText(/処理中/)).toBeNull();

    preset.value = 'max';
    rerender(<SaveBar />);
    expect(screen.queryByRole('button', { name: 'クリア' })).toBeNull();
    expect(screen.getByRole('button', { name: '写真に保存(2)' })).not.toBeDisabled();
  });
});

describe('<SaveBar> clear confirmation dialog', () => {
  it('opens on クリア click, focuses キャンセル, traps Tab/Shift+Tab, and returns focus on キャンセル', () => {
    files.value = [completed('a', 100, 40), completed('b', 100, 40)];
    shareJpegAtStandard('a', 'b');
    render(<SaveBar />);

    const clearBtn = screen.getByRole('button', { name: 'クリア' });
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(clearBtn);

    const dialog = screen.getByRole('dialog', { name: '一覧をクリアしますか？' });
    expect(dialog).toHaveAccessibleDescription('一覧の画像と圧縮結果を消して、最初の画面に戻ります。');

    const cancelBtn = within(dialog).getByRole('button', { name: 'キャンセル' });
    const confirmBtn = within(dialog).getByRole('button', { name: 'クリア' });

    // Safe action receives initial focus.
    expect(document.activeElement).toBe(cancelBtn);

    // Tab cycles キャンセル -> クリア -> キャンセル.
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(document.activeElement).toBe(confirmBtn);
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(document.activeElement).toBe(cancelBtn);

    // Shift+Tab cycles キャンセル -> クリア -> キャンセル.
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(confirmBtn);
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(cancelBtn);

    // If focus sits on a non-button inside the dialog, Tab / Shift+Tab still land on a button.
    const title = within(dialog).getByRole('heading', { name: '一覧をクリアしますか？' });
    title.tabIndex = -1;
    title.focus();
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(document.activeElement).toBe(cancelBtn);
    title.focus();
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(confirmBtn);

    // Cancel keeps list and recorded settings, closes dialog, and returns focus to SaveBar クリア.
    fireEvent.click(cancelBtn);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(files.value).toHaveLength(2);
    expect(sharedSettings.value.size).toBe(2);
    expect(document.activeElement).toBe(clearBtn);
  });

  it('pressing Escape closes the dialog without clearing and returns focus to クリア', () => {
    files.value = [completed('a', 100, 40)];
    shareJpegAtStandard('a');
    render(<SaveBar />);

    const clearBtn = screen.getByRole('button', { name: 'クリア' });
    fireEvent.click(clearBtn);
    const dialog = screen.getByRole('dialog', { name: '一覧をクリアしますか？' });

    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(files.value).toHaveLength(1);
    expect(sharedSettings.value.size).toBe(1);
    expect(document.activeElement).toBe(clearBtn);
  });

  it('confirming クリア empties files, clears sharedSettings, and revokes thumbnails', () => {
    const revoke = vi.fn();
    (URL as unknown as { revokeObjectURL: (url: string) => void }).revokeObjectURL = revoke;

    files.value = [{ ...completed('a', 100, 40), thumbUrl: 'blob:thumb-a' }];
    shareJpegAtStandard('a');
    render(<SaveBar />);

    fireEvent.click(screen.getByRole('button', { name: 'クリア' }));
    const dialog = screen.getByRole('dialog', { name: '一覧をクリアしますか？' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'クリア' }));

    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:thumb-a');
    expect(files.value).toEqual([]);
    expect(sharedSettings.value.size).toBe(0);
  });
});
