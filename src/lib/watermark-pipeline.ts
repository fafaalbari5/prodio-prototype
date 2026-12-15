import { execFile } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { promisify } from "node:util";
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import sharp from "sharp";
import { createGetPresignedUrl, createR2Client, getR2Config } from "@/lib/r2";

const execFileAsync = promisify(execFile);

export type MediaCategory = "IMAGE" | "VIDEO" | "AUDIO";

export type WatermarkResult = {
  originalKey: string;
  previewKey: string;
  previewUrl: string;
  originalSizeBytes: number;
  previewSizeBytes: number;
  durationMs: number;
};

function buildWatermarkSvg(width: number, height: number): Buffer {
  const fontSize = Math.max(24, Math.round(width * 0.055));
  const svg = `
    <svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
      <g transform="translate(${width / 2}, ${height / 2}) rotate(-25)">
        <text
          x="0"
          y="0"
          text-anchor="middle"
          dominant-baseline="middle"
          font-family="Arial, Helvetica, sans-serif"
          font-size="${fontSize}"
          font-weight="700"
          fill="rgba(255,255,255,0.42)"
          stroke="rgba(0,0,0,0.45)"
          stroke-width="2"
          letter-spacing="4"
        >PREVIEW ONLY • STUDIO</text>
      </g>
    </svg>
  `;
  return Buffer.from(svg);
}

async function downloadFromR2(key: string, destPath: string): Promise<number> {
  const { bucketName } = getR2Config();
  const client = createR2Client();

  const res = await client.send(new GetObjectCommand({ Bucket: bucketName, Key: key }));
  if (!res.Body) {
    throw new Error(`Objek R2 tidak ditemukan: ${key}`);
  }

  const nodeStream =
    res.Body instanceof Readable ? res.Body : Readable.fromWeb(res.Body as never);
  await pipeline(nodeStream, createWriteStream(destPath));

  const info = await stat(destPath);
  return info.size;
}

async function uploadToR2(key: string, filePath: string, contentType: string): Promise<number> {
  const { bucketName } = getR2Config();
  const client = createR2Client();
  const data = await readFile(filePath);

  await client.send(
    new PutObjectCommand({
      Bucket: bucketName,
      Key: key,
      Body: data,
      ContentType: contentType,
    })
  );

  return data.byteLength;
}

async function watermarkImage(inputPath: string, outputPath: string): Promise<void> {
  const { data: resizedBuffer, info } = await sharp(inputPath)
    .rotate()
    .resize({
      width: 1280,
      withoutEnlargement: true,
    })
    .toBuffer({ resolveWithObject: true });

  await sharp(resizedBuffer)
    .composite([{ input: buildWatermarkSvg(info.width, info.height), gravity: "center" }])
    .webp({ quality: 75 })
    .toFile(outputPath);
}

async function watermarkVideo(inputPath: string, outputPath: string, workDir: string): Promise<void> {
  const overlayPngPath = path.join(workDir, "watermark.png");
  const svg = buildWatermarkSvg(640, 240);
  await sharp(svg).png().toFile(overlayPngPath);

  await execFileAsync("ffmpeg", [
    "-y",
    "-i",
    inputPath,
    "-i",
    overlayPngPath,
    "-filter_complex",
    "[0:v]scale='min(1280,iw)':-2[scaled];[scaled][1:v]overlay=(W-w)/2:(H-h)/2:format=auto",
    "-c:v",
    "libx264",
    "-crf",
    "28",
    "-preset",
    "veryfast",
    "-threads",
    "1",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "96k",
    "-movflags",
    "+faststart",
    outputPath,
  ]);
}

async function watermarkAudio(inputPath: string, outputPath: string): Promise<void> {
  await execFileAsync("ffmpeg", [
    "-y",
    "-i",
    inputPath,
    "-filter_complex",
    "aevalsrc=0.08*sin(2*PI*880*t)*lt(mod(t\\,8)\\,0.12):s=44100[wm];[0:a][wm]amix=inputs=2:duration=first:dropout_transition=0",
    "-c:a",
    "libmp3lame",
    "-b:a",
    "96k",
    outputPath,
  ]);
}

export async function processAutoWatermark(params: {
  originalKey: string;
  category: MediaCategory;
}): Promise<WatermarkResult> {
  const start = Date.now();
  const workDir = path.join(os.tmpdir(), `proddioo-wm-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  await mkdir(workDir, { recursive: true });

  try {
    const ext = path.extname(params.originalKey) || ".bin";
    const inputPath = path.join(workDir, `original${ext}`);
    const originalSizeBytes = await downloadFromR2(params.originalKey, inputPath);

    const baseName = path.basename(params.originalKey, ext);
    let outputPath = "";
    let previewExt = "";
    let previewContentType = "";

    if (params.category === "IMAGE") {
      previewExt = ".webp";
      previewContentType = "image/webp";
      outputPath = path.join(workDir, `preview${previewExt}`);
      await watermarkImage(inputPath, outputPath);
    } else if (params.category === "VIDEO") {
      previewExt = ".mp4";
      previewContentType = "video/mp4";
      outputPath = path.join(workDir, `preview${previewExt}`);
      await watermarkVideo(inputPath, outputPath, workDir);
    } else {
      previewExt = ".mp3";
      previewContentType = "audio/mpeg";
      outputPath = path.join(workDir, `preview${previewExt}`);
      await watermarkAudio(inputPath, outputPath);
    }

    const previewKey = `poc-wm/previews/${baseName}_wm${previewExt}`;
    const previewSizeBytes = await uploadToR2(previewKey, outputPath, previewContentType);
    const previewUrl = await createGetPresignedUrl({ key: previewKey, expiresInSec: 1800 });

    return {
      originalKey: params.originalKey,
      previewKey,
      previewUrl,
      originalSizeBytes,
      previewSizeBytes,
      durationMs: Date.now() - start,
    };
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

