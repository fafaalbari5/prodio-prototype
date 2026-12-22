import { PassThrough } from "node:stream";
import path from "node:path";
import * as archiver from "archiver";
import {
  getObjectReadableStream,
  uploadBufferToObject,
} from "@/modules/media/adapters/r2-storage.adapter";
import {
  computeBufferSha256,
  readStreamWithSha256,
} from "@/modules/media/domain/integrity-hash";
import type { AssetVersion } from "@/modules/media/types";

/**
 * Menggabungkan semua versi file asli (tanpa watermark, resolusi penuh) menjadi 1 file .zip
 * menggunakan mode STORE (tanpa kompresi ulang) sekaligus memverifikasi integritas SHA-256
 * setiap file master dari R2 (anti-tampering) dan menyertakan manifes CHECKSUMS.sha256.
 */
export async function bundleCleanVersionsToZip(params: {
  contractId: string;
  versions: AssetVersion[];
}): Promise<{
  zipKey: string;
  zipSizeBytes: number;
  zipSha256: string;
  verifiedAt: string;
}> {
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

  const verifiedAt = new Date().toISOString();
  const checksumLines: string[] = [
    `# Proddioo Studio — Asset Integrity Manifest (SHA-256)`,
    `# Contract ID : ${params.contractId}`,
    `# Verified At : ${verifiedAt}`,
    ``,
  ];

  for (const version of validVersions) {
    const ext = path.extname(version.fileName) || path.extname(version.originalKey) || "";
    const baseName = path.basename(version.fileName, ext).replace(/[^a-zA-Z0-9._-]/g, "_");
    const entryName = `v${version.versionNumber}_${baseName}${ext}`;

    const stream = await getObjectReadableStream(version.originalKey);
    const { buffer, sha256: actualSha256 } = await readStreamWithSha256(stream);

    // Anti-tampering check: cocokkan hash aktual dari R2 dengan hash yang tercatat saat upload
    if (version.originalSha256 && actualSha256 !== version.originalSha256) {
      throw new Error(
        `INTEGRITY_MISMATCH: File master v${version.versionNumber} (${version.fileName}) gagal verifikasi SHA-256. Rilis diblokir.`
      );
    }

    checksumLines.push(`${actualSha256}  ${entryName}`);
    archive.append(buffer, { name: entryName });
  }

  archive.append(Buffer.from(`${checksumLines.join("\n")}\n`, "utf8"), {
    name: "CHECKSUMS.sha256",
  });

  await archive.finalize();
  const zipBuffer = await bufferPromise;
  const zipSha256 = computeBufferSha256(zipBuffer);

  const zipKey = `media/archives/${params.contractId}/deliverables_clean_${Date.now()}.zip`;
  const zipSizeBytes = await uploadBufferToObject(zipKey, zipBuffer, "application/zip");

  return { zipKey, zipSizeBytes, zipSha256, verifiedAt };
}
