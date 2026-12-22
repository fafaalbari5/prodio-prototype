import { execFile } from "node:child_process";
import { mkdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import {
  downloadObjectToFile,
  uploadFileToObject,
} from "@/modules/media/adapters/r2-storage.adapter";
import { computeFileSha256 } from "@/modules/media/domain/integrity-hash";
import type { AssetCategory } from "@/modules/media/types";

const execFileAsync = promisify(execFile);

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function formatWibTimestamp(date: Date): string {
  const formatted = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
  return `${formatted} WIB`;
}

function buildDynamicWatermarkLabel(params: {
  clientName: string;
  contractId: string;
  versionNumber: number;
  timestampWib: string;
}): {
  primaryLine: string;
  secondaryLine: string;
  fullLabel: string;
} {
  const client = params.clientName.trim().toUpperCase() || "CLIENT";
  const contract = params.contractId.trim().toUpperCase();
  const primaryLine = `PREVIEW ONLY • ${client}`;
  const secondaryLine = `${contract} • v${params.versionNumber} • ${params.timestampWib}`;
  return {
    primaryLine,
    secondaryLine,
    fullLabel: `${primaryLine} | ${secondaryLine}`,
  };
}

function buildDynamicWatermarkSvg(
  width: number,
  height: number,
  primaryLine: string,
  secondaryLine: string
): Buffer {
  const primarySize = Math.max(18, Math.min(48, Math.round(width * 0.042)));
  const secondarySize = Math.max(12, Math.min(26, Math.round(primarySize * 0.56)));
  const stampSize = Math.max(11, Math.min(16, Math.round(width * 0.016)));
  const lineGap = Math.round(primarySize * 1.15);

  const safePrimary = escapeXml(primaryLine);
  const safeSecondary = escapeXml(secondaryLine);

  const svg = `
    <svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
      <g transform="translate(${width / 2}, ${height / 2}) rotate(-24)">
        <text
          x="0"
          y="${-Math.round(lineGap * 0.35)}"
          text-anchor="middle"
          dominant-baseline="middle"
          font-family="Arial, Helvetica, sans-serif"
          font-size="${primarySize}"
          font-weight="700"
          fill="rgba(255,255,255,0.44)"
          stroke="rgba(0,0,0,0.52)"
          stroke-width="2"
          letter-spacing="3"
        >${safePrimary}</text>
        <text
          x="0"
          y="${Math.round(lineGap * 0.65)}"
          text-anchor="middle"
          dominant-baseline="middle"
          font-family="monospace"
          font-size="${secondarySize}"
          font-weight="700"
          fill="rgba(255,255,255,0.42)"
          stroke="rgba(0,0,0,0.52)"
          stroke-width="1.5"
          letter-spacing="1.5"
        >${safeSecondary}</text>
      </g>
      <text
        x="${width - 16}"
        y="${height - 14}"
        text-anchor="end"
        font-family="monospace"
        font-size="${stampSize}"
        font-weight="600"
        fill="rgba(255,255,255,0.55)"
        stroke="rgba(0,0,0,0.65)"
        stroke-width="1"
      >${safeSecondary}</text>
    </svg>
  `;
  return Buffer.from(svg);
}

async function watermarkImage(
  inputPath: string,
  outputPath: string,
  primaryLine: string,
  secondaryLine: string
): Promise<void> {
  const { data: resizedBuffer, info } = await sharp(inputPath)
    .rotate()
    .resize({
      width: 1280,
      withoutEnlargement: true,
    })
    .toBuffer({ resolveWithObject: true });

  await sharp(resizedBuffer)
    .composite([
      {
        input: buildDynamicWatermarkSvg(info.width, info.height, primaryLine, secondaryLine),
        gravity: "center",
      },
    ])
    .webp({ quality: 75 })
    .toFile(outputPath);
}

async function watermarkVideo(
  inputPath: string,
  outputPath: string,
  workDir: string,
  primaryLine: string,
  secondaryLine: string
): Promise<void> {
  const overlayPngPath = path.join(workDir, "watermark.png");
  await sharp(buildDynamicWatermarkSvg(960, 420, primaryLine, secondaryLine))
    .png()
    .toFile(overlayPngPath);

  await execFileAsync("ffmpeg", [
    "-y",
    "-i",
    inputPath,
    "-i",
    overlayPngPath,
    "-filter_complex",
    "[0:v]scale='min(1280,iw)':-2[scaled];[1:v][scaled]scale2ref=w=iw*0.85:h=-1[wm][base];[base][wm]overlay=(W-w)/2:(H-h)/2:format=auto",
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

export async function runAutoWatermarkPipeline(params: {
  contractId: string;
  clientName: string;
  versionNumber: number;
  originalKey: string;
  category: AssetCategory;
}): Promise<{
  previewKey: string;
  originalSizeBytes: number;
  previewSizeBytes: number;
  originalSha256: string;
  watermarkLabel: string;
}> {
  const workDir = path.join(
    os.tmpdir(),
    `proddioo-m1-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
  await mkdir(workDir, { recursive: true });

  try {
    const ext = path.extname(params.originalKey) || ".bin";
    const inputPath = path.join(workDir, `original${ext}`);
    const originalSizeBytes = await downloadObjectToFile(params.originalKey, inputPath);

    // 1. Hitung sidik jari integritas SHA-256 file master asli secara streaming
    const originalSha256 = await computeFileSha256(inputPath);

    // 2. Susun label Dynamic Watermark (Nama Klien + ID Kontrak + Versi + Timestamp WIB)
    const timestampWib = formatWibTimestamp(new Date());
    const { primaryLine, secondaryLine, fullLabel } = buildDynamicWatermarkLabel({
      clientName: params.clientName,
      contractId: params.contractId,
      versionNumber: params.versionNumber,
      timestampWib,
    });

    let previewExt = ".webp";
    let contentType = "image/webp";
    let outputPath = "";

    if (params.category === "IMAGE") {
      previewExt = ".webp";
      contentType = "image/webp";
      outputPath = path.join(workDir, `preview${previewExt}`);
      await watermarkImage(inputPath, outputPath, primaryLine, secondaryLine);
    } else if (params.category === "VIDEO") {
      previewExt = ".mp4";
      contentType = "video/mp4";
      outputPath = path.join(workDir, `preview${previewExt}`);
      await watermarkVideo(inputPath, outputPath, workDir, primaryLine, secondaryLine);
    } else {
      previewExt = ".mp3";
      contentType = "audio/mpeg";
      outputPath = path.join(workDir, `preview${previewExt}`);
      await watermarkAudio(inputPath, outputPath);
    }

    const previewKey = `media/previews/${params.contractId}/v${params.versionNumber}_wm_${Date.now()}${previewExt}`;
    const previewSizeBytes = await uploadFileToObject(previewKey, outputPath, contentType);

    return {
      previewKey,
      originalSizeBytes,
      previewSizeBytes,
      originalSha256,
      watermarkLabel:
        params.category === "AUDIO"
          ? `AUDIO BEEP 880Hz (8s) | ${secondaryLine}`
          : fullLabel,
    };
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
