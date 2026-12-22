import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import type { Readable } from "node:stream";

/**
 * Menghitung hash SHA-256 dari file lokal secara streaming (hemat RAM untuk video besar).
 */
export async function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filePath);

    stream.on("data", (chunk: Buffer | string) => {
      hash.update(chunk);
    });
    stream.on("end", () => {
      resolve(hash.digest("hex"));
    });
    stream.on("error", reject);
  });
}

/**
 * Menghitung hash SHA-256 dari Buffer (mis. arsip ZIP final sebelum diunggah ke R2).
 */
export function computeBufferSha256(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

/**
 * Membaca stream dari R2 menjadi Buffer sekaligus menghitung SHA-256 secara real-time
 * untuk verifikasi anti-tampering sebelum file dimasukkan ke paket ZIP.
 */
export async function readStreamWithSha256(stream: Readable): Promise<{
  buffer: Buffer;
  sha256: string;
}> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const chunks: Buffer[] = [];

    stream.on("data", (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      hash.update(buf);
      chunks.push(buf);
    });
    stream.on("end", () => {
      resolve({
        buffer: Buffer.concat(chunks),
        sha256: hash.digest("hex"),
      });
    });
    stream.on("error", reject);
  });
}

