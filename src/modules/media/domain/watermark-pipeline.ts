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
import type { AssetCategory } from "@/modules/media/types";

const execFileAsync = promisify(execFile);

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
          fill="rgba(255,255,255,0.44)"
          stroke="rgba(0,0,0,0.48)"
          stroke-width="2"
          letter-spacing="4"
        >PREVIEW ONLY • STUDIO</text>
      </g>
    </svg>
  `;
  return Buffer.from(svg);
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

async function watermarkVideo(
  inputPath: string,
  outputPath: string,
  workDir: string
): Promise<void> {
  const overlayPngPath = path.join(workDir, "watermark.png");
  await sharp(buildWatermarkSvg(640, 240)).png().toFile(overlayPngPath);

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

export async function runAutoWatermarkPipeline(params: {
  contractId: string;
  versionNumber: number;
  originalKey: string;
  category: AssetCategory;
}): Promise<{
  previewKey: string;
  originalSizeBytes: number;
  previewSizeBytes: number;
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

    let previewExt = ".webp";
    let contentType = "image/webp";
    let outputPath = "";

    if (params.category === "IMAGE") {
      previewExt = ".webp";
      contentType = "image/webp";
      outputPath = path.join(workDir, `preview${previewExt}`);
      await watermarkImage(inputPath, outputPath);
    } else if (params.category === "VIDEO") {
      previewExt = ".mp4";
      contentType = "video/mp4";
      outputPath = path.join(workDir, `preview${previewExt}`);
      await watermarkVideo(inputPath, outputPath, workDir);
    } else {
      previewExt = ".mp3";
      contentType = "audio/mpeg";
      outputPath = path.join(workDir, `preview${previewExt}`);
      await watermarkAudio(inputPath, outputPath);
    }

    const previewKey = `media/previews/${params.contractId}/v${params.versionNumber}_wm_${Date.now()}${previewExt}`;
    const previewSizeBytes = await uploadFileToObject(previewKey, outputPath, contentType);

    return { previewKey, originalSizeBytes, previewSizeBytes };
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

