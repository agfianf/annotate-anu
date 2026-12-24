/** Puts images from this computer into the file share, a few at a time. */

import { shareApi } from '../api/share';
import { getApiErrorMessage } from '@/lib/api-error';

const FILES_PER_REQUEST = 20;
const BYTES_PER_REQUEST = 100 * 1024 * 1024;

export interface UploadProgress {
  done: number;
  total: number;
}

export interface UploadResult {
  /** Where each file went, by file. */
  paths: Map<File, string>;
  failed: { name: string; reason: string }[];
}

/** Files of one name go into different requests: the answer names the ones that failed, and two would be mixed up. */
function toBatches(files: File[]): File[][] {
  const batches: File[][] = [];
  let bytes = 0;
  for (const file of files) {
    const current = batches.at(-1);
    if (!current || current.length === FILES_PER_REQUEST || bytes + file.size > BYTES_PER_REQUEST || current.some(({ name }) => name === file.name)) {
      batches.push([file]);
      bytes = file.size;
    } else {
      current.push(file);
      bytes += file.size;
    }
  }
  return batches;
}

/** The API refuses a whole request when one of its files is not allowed. */
const wasRefused = (error: unknown) => {
  const status = (error as { response?: { status?: number } }).response?.status;
  return status === 400 || status === 413 || status === 422;
};

export async function uploadImages(
  folder: string,
  files: File[],
  onProgress: (progress: UploadProgress) => void
): Promise<UploadResult> {
  const result: UploadResult = { paths: new Map(), failed: [] };
  let settled = 0;
  const batches = toBatches(files);
  for (let batch = batches.shift(); batch; batch = batches.shift()) {
    try {
      const response = await shareApi.uploadFiles(folder, batch, (percent) =>
        onProgress({ done: settled + Math.floor((batch.length * percent) / 100), total: files.length })
      );
      // The answer lists the saved files in the order they were sent, without the ones that failed.
      const failures = [...response.failed];
      const saved = [...response.uploaded];
      for (const file of batch) {
        const failure = failures.findIndex((candidate) => candidate.filename === file.name);
        if (failure >= 0) {
          result.failed.push({ name: file.name, reason: failures.splice(failure, 1)[0].reason });
        } else {
          const path = saved.shift();
          if (path) result.paths.set(file, path);
        }
      }
    } catch (err) {
      if (batch.length > 1 && wasRefused(err)) {
        // One by one, so that the good files get through and each bad one has its own reason.
        batches.unshift(...batch.map((file) => [file]));
        continue;
      }
      const reason = getApiErrorMessage(err, 'The upload did not go through');
      batch.forEach((file) => result.failed.push({ name: file.name, reason }));
    }
    settled += batch.length;
    onProgress({ done: settled, total: files.length });
  }
  return result;
}
