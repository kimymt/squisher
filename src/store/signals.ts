import { signal, computed } from "@preact/signals";
import type { FileItem, OutputFormat } from "../lib/types";
import type { Preset } from "../lib/presets";

export interface SharedRecord {
  preset: Preset;
  outputFormat: OutputFormat;
}

export interface SharedEntry extends SharedRecord {
  id: string;
}

export const files = signal<FileItem[]>([]);
export const preset = signal<Preset>("standard");
export const skipLarger = signal<boolean>(true);
/** Non-null while the last save attempt is showing an error/notice in the SaveBar. */
export const saveError = signal<string | null>(null);
/** Whether the "Add to Home Screen" hint is currently visible. */
export const showInstallBanner = signal<boolean>(false);

/**
 * Per-file compression settings (`preset` + `outputFormat`) recorded at the
 * last successful save via Web Share / download.
 *
 * IMPORTANT: 必ず `markShared()` 経由で更新する。直接 `sharedSettings.value.set(...)`
 * を呼ぶと @preact/signals が変更を検知できず(Object.is で reference 等価)、
 * `saveableFiles` / `allShared` の computed が再計算されない silent bug になる。
 */
export const sharedSettings = signal<Map<string, SharedRecord>>(new Map());

/**
 * Whether `item` is currently in its saved state: compression finished and
 * both the active quality preset and the row's output format match the
 * combination recorded when the row was last saved.
 */
export const isFileShared = (item: FileItem): boolean => {
  const saved = sharedSettings.value.get(item.id);
  const currentPreset = preset.value;
  return (
    item.status === "completed" &&
    saved !== undefined &&
    saved.preset === currentPreset &&
    saved.outputFormat === item.outputFormat
  );
};

export const totalOriginalSize = computed(() =>
  files.value.reduce((sum, f) => sum + f.file.size, 0)
);

export const totalCompressedSize = computed(() =>
  files.value.reduce((sum, f) => {
    if (f.status !== "completed" || !f.result) return sum;
    if (skipLarger.value && f.result.larger) return sum + f.file.size;
    return sum + f.result.blob.size;
  }, 0)
);

export const saveableFiles = computed(() =>
  files.value.filter(
    (f) =>
      f.status === "completed" &&
      f.result &&
      !(skipLarger.value && f.result.larger) &&
      !isFileShared(f)
  )
);

export const canSave = computed(() => saveableFiles.value.length > 0);

/** Files still being processed (pending or processing). Drives the "N 件処理中" caption. */
export const processingCount = computed(
  () =>
    files.value.filter((f) => f.status === "pending" || f.status === "processing")
      .length
);

/** Whether every saveable file is currently saved (= "全て保存済み" state). */
export const allShared = computed(
  () =>
    files.value.some(isFileShared) &&
    files.value.every(
      (f) =>
        isFileShared(f) ||
        f.status === "error" ||
        (skipLarger.value && f.status === "completed" && f.result?.larger === true)
    )
);

let idCounter = 0;
export const nextId = (): string => `f${++idCounter}`;

/** Release a row's thumbnail object URL. No-op for rows without one. */
const revokeThumb = (url: string | undefined): void => {
  if (url) URL.revokeObjectURL(url);
};

export const updateFile = (id: string, patch: Partial<FileItem>): void => {
  files.value = files.value.map((f) => {
    if (f.id !== id) return f;
    // Replacing a row's thumbUrl orphans the old object URL — revoke it
    // here so no caller can leak one by overwriting.
    if (patch.thumbUrl !== undefined && f.thumbUrl && f.thumbUrl !== patch.thumbUrl) {
      revokeThumb(f.thumbUrl);
    }
    return { ...f, ...patch };
  });
};

export const addFiles = (newFiles: FileItem[]): void => {
  files.value = [...files.value, ...newFiles];
  saveError.value = null;
};

/**
 * Drop every row and release per-row resources (thumbnail object URLs,
 * and with them the retained result blobs once rows are gone).
 *
 * 「クリア」ボタンは必ずこれを呼ぶこと — `files.value = []` で直接空にすると
 * thumbUrl が revoke されず、blob がセッション終了まで滞留する。
 */
export const clearFiles = (): void => {
  for (const f of files.value) revokeThumb(f.thumbUrl);
  files.value = [];
  sharedSettings.value = new Map();
  saveError.value = null;
};

/**
 * Record the compression settings (`preset` + `outputFormat`) for files that
 * were just saved to Photos / downloaded.
 *
 * 必ずこの helper を使って sharedSettings を更新する。直接 `.set()` を使うと
 * computed (`saveableFiles`, `canSave`, `allShared`) が再計算されない。
 */
export const markShared = (entries: SharedEntry[]): void => {
  if (entries.length === 0) return;
  const next = new Map(sharedSettings.value);
  for (const { id, preset: savedPreset, outputFormat } of entries) {
    next.set(id, { preset: savedPreset, outputFormat });
  }
  sharedSettings.value = next;
};
