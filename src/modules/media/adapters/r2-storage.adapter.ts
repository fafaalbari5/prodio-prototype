import { createWriteStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

let cachedClient: S3Client | null = null;

function getR2Env() {
  const accountId = process.env.R2_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const bucketName = process.env.R2_BUCKET_NAME;

  if (!accountId || !accessKeyId || !secretAccessKey || !bucketName) {
    throw new Error(
      "Missing Cloudflare R2 environment variables in .env.local."
    );
  }

  return { accountId, accessKeyId, secretAccessKey, bucketName };
}

function getClient(): S3Client {
  if (cachedClient) return cachedClient;
  const { accountId, accessKeyId, secretAccessKey } = getR2Env();
  cachedClient = new S3Client({
    region: "auto",
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId, secretAccessKey },
  });
  return cachedClient;
}

export async function presignPutObject(params: {
  key: string;
  contentType: string;
  expiresInSec?: number;
}): Promise<string> {
  const { bucketName } = getR2Env();
  const cmd = new PutObjectCommand({
    Bucket: bucketName,
    Key: params.key,
    ContentType: params.contentType,
  });
  return getSignedUrl(getClient(), cmd, { expiresIn: params.expiresInSec ?? 900 });
}

export async function presignGetObject(params: {
  key: string;
  expiresInSec?: number;
  downloadFileName?: string;
}): Promise<string> {
  const { bucketName } = getR2Env();
  const cmd = new GetObjectCommand({
    Bucket: bucketName,
    Key: params.key,
    ...(params.downloadFileName
      ? { ResponseContentDisposition: `attachment; filename="${params.downloadFileName}"` }
      : {}),
  });
  return getSignedUrl(getClient(), cmd, { expiresIn: params.expiresInSec ?? 1800 });
}

export async function headObjectSize(key: string): Promise<number> {
  const { bucketName } = getR2Env();
  const res = await getClient().send(new HeadObjectCommand({ Bucket: bucketName, Key: key }));
  return res.ContentLength ?? 0;
}

export async function getObjectReadableStream(key: string): Promise<Readable> {
  const { bucketName } = getR2Env();
  const res = await getClient().send(new GetObjectCommand({ Bucket: bucketName, Key: key }));
  if (!res.Body) {
    throw new Error(`Objek R2 tidak ditemukan: ${key}`);
  }
  return res.Body instanceof Readable ? res.Body : Readable.fromWeb(res.Body as never);
}

export async function downloadObjectToFile(key: string, destPath: string): Promise<number> {
  const stream = await getObjectReadableStream(key);
  await pipeline(stream, createWriteStream(destPath));
  const info = await stat(destPath);
  return info.size;
}

export async function uploadFileToObject(
  key: string,
  filePath: string,
  contentType: string
): Promise<number> {
  const { bucketName } = getR2Env();
  const body = await readFile(filePath);
  await getClient().send(
    new PutObjectCommand({
      Bucket: bucketName,
      Key: key,
      Body: body,
      ContentType: contentType,
    })
  );
  return body.byteLength;
}

export async function uploadBufferToObject(
  key: string,
  body: Buffer,
  contentType: string
): Promise<number> {
  const { bucketName } = getR2Env();
  await getClient().send(
    new PutObjectCommand({
      Bucket: bucketName,
      Key: key,
      Body: body,
      ContentType: contentType,
    })
  );
  return body.byteLength;
}

export async function deleteObjects(keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  const { bucketName } = getR2Env();
  await getClient().send(
    new DeleteObjectsCommand({
      Bucket: bucketName,
      Delete: {
        Objects: keys.map((key) => ({ Key: key })),
        Quiet: true,
      },
    })
  );
}

