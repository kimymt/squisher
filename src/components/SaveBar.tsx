import { useRef } from "preact/hooks";
import {
  canSave,
  saveableFiles,
  totalCompressedSize,
  totalOriginalSize,
  skipLarger,
  saveError,
  processingCount,
  allShared,
  clearFiles,
  files,
} from "../store/signals";
import { handleSave } from "../app";
import { formatBytesPair } from "../lib/format";

/**
 * SaveBar state matrix (driven by saveableFiles / processingCount / allShared):
 *
 *   Saveable | Processing | Shared    | Actions                          | Caption
 *   ---------|------------|-----------|----------------------------------|----------------------
 *   0        | 0          | 0         | (n/a — EmptyCard shown instead)  |
 *   0        | N          | 0         | disabled "(0)"                   | "N 件処理中"
 *   M (>0)   | N (>0)     | any       | enable "(M)"                     | "他 N 件処理中"
 *   N        | 0          | 0         | enable "(N)"                     | (none)
 *   M (>0)   | 0          | K (>0)    | enable "(M)"                     | (none)
 *   0        | 0          | N (all)   | "クリア" + disabled "全て保存済み" | (none)
 */
const buttonLabel = (): string => {
  if (allShared.value) return "全て保存済み";
  return `写真に保存(${saveableFiles.value.length})`;
};

const caption = (): string | null => {
  if (allShared.value) return null;
  const proc = processingCount.value;
  if (proc === 0) return null;
  return saveableFiles.value.length > 0 ? `他 ${proc} 件処理中` : `${proc} 件処理中`;
};

export const SaveBar = () => {
  const clearBtnRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  const confirmBtnRef = useRef<HTMLButtonElement>(null);

  const captionText = caption();
  const buttonDisabled = allShared.value || !canSave.value;

  const openConfirm = (): void => {
    dialogRef.current?.showModal();
    cancelBtnRef.current?.focus();
  };

  const closeConfirm = (): void => {
    dialogRef.current?.close();
  };

  const confirmClear = (): void => {
    // Close the modal before dropping the rows. Removing an open <dialog>
    // can leave the rest of the page inert.
    dialogRef.current?.close();
    clearFiles();
  };

  const handleDialogClose = (): void => {
    if (files.value.length > 0 && clearBtnRef.current?.isConnected) {
      clearBtnRef.current.focus();
    }
  };

  const handleDialogKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== "Tab") return;
    const cancelBtn = cancelBtnRef.current;
    const confirmBtn = confirmBtnRef.current;
    if (!cancelBtn || !confirmBtn) return;
    e.preventDefault();
    if (document.activeElement === cancelBtn) {
      confirmBtn.focus();
    } else if (document.activeElement === confirmBtn) {
      cancelBtn.focus();
    } else {
      (e.shiftKey ? confirmBtn : cancelBtn).focus();
    }
  };

  return (
    <footer class="save-bar" aria-label="保存">
      <div class="toolbar-options">
        <span class="totals mono" aria-label="合計サイズ">
          {formatBytesPair(totalOriginalSize.value, totalCompressedSize.value)}
        </span>
        <label class="switch">
          <input
            type="checkbox"
            checked={skipLarger.value}
            onChange={(e) =>
              (skipLarger.value = (e.currentTarget as HTMLInputElement).checked)
            }
          />
          サイズ増は保存スキップ
        </label>
      </div>
      {saveError.value && <div class="save-error" role="alert">{saveError.value}</div>}
      <div class="save-actions">
        {allShared.value && (
          <button
            ref={clearBtnRef}
            type="button"
            class="btn btn-clear"
            onClick={openConfirm}
          >
            クリア
          </button>
        )}
        <button
          type="button"
          class="btn btn-primary btn-full"
          disabled={buttonDisabled}
          aria-disabled={buttonDisabled}
          onClick={() => void handleSave()}
        >
          {buttonLabel()}
        </button>
      </div>
      {captionText && (
        <div class="save-caption" aria-live="polite">
          {captionText}
        </div>
      )}
      {allShared.value && (
        <dialog
          ref={dialogRef}
          class="confirm-dialog"
          aria-labelledby="clear-confirm-title"
          aria-describedby="clear-confirm-desc"
          onClose={handleDialogClose}
          onKeyDown={handleDialogKeyDown}
        >
          <div class="confirm-body">
            <h1 id="clear-confirm-title" class="confirm-title">
              一覧をクリアしますか？
            </h1>
            <p id="clear-confirm-desc" class="confirm-message">
              一覧の画像と圧縮結果を消して、最初の画面に戻ります。
            </p>
          </div>
          <div class="confirm-actions">
            <button
              ref={cancelBtnRef}
              type="button"
              class="confirm-btn confirm-cancel"
              autofocus
              onClick={closeConfirm}
            >
              キャンセル
            </button>
            <button
              ref={confirmBtnRef}
              type="button"
              class="confirm-btn confirm-submit"
              onClick={confirmClear}
            >
              クリア
            </button>
          </div>
        </dialog>
      )}
    </footer>
  );
};
