import { PassThrough } from "node:stream";
import path from "node:path";
import * as archiver from "archiver";
import {
  getObjectReadableStream,
  uploadBufferToObject,
} from "@/modules/media/adapters/r2-storage.adapter";
import type { AssetVersion } from "@/modules/media/types";

/**
 * Menggabungkan semua versi file asli (tanpa watermark, resolusi penuh) menjadi 1 file .zip
 * menggunakan mode STORE (tanpa kompresi ulang) agar hemat CPU/RAM.
 */
export async function bundleCleanVersionsToZip(params: {
  contractId: string;
  versions: AssetVersion[];
}): Promise<{ zipKey: string; zipSizeBytes: number }> {
  const validVersions = params.versions.filter(
    (v) => v.status !== "UPLOADING" && v.status !== "FAILED"
  );
  if (validVersions.length === 0) {
    throw new Error("Tidak ada versi file asli yang siap dibungkus ke ZIP.");
  }

  const archive = new archiver.ZipArchive({ store: true });
  const passThrough = new PassThrough();
  const chunks: Buffer[] = [];

  const bufferPromise = new Promise<Buffer>((resolve, reject) => {
    passThrough.on("data", (chunk: Buffer) => chunks.push(chunk));
    passThrough.on("end", () => resolve(Buffer.concat(chunks)));
    passThrough.on("error", reject);
    archive.on("error", reject);
  });

  archive.pipe(passThrough);

  for (const version of validVersions) {
    const ext = path.extname(version.fileName) || path.extname(version.originalKey) || "";
    const baseName = path.basename(version.fileName, ext).replace(/[^a-zA-Z0-9._-]/g, "_");
    const entryName = `v${version.versionNumber}_${baseName}${ext}`;

    const stream = await getObjectReadableStream(version.originalKey);
    archive.append(stream, { name: entryName });
  }

  await archive.finalize();
  const zipBuffer = await bufferPromise;

  const zipKey = `media/archives/${params.contractId}/deliverables_clean_${Date.now()}.zip`;
  const zipSizeBytes = await uploadBufferToObject(zipKey, zipBuffer, "application/zip");

  return { zipKey, zipSizeBytes };
}

