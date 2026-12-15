import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export function getR2Config() {
  const accountId = process.env.R2_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const bucketName = process.env.R2_BUCKET_NAME;

  if (!accountId || !accessKeyId || !secretAccessKey || !bucketName) {
    throw new Error(
      "Missing Cloudflare R2 environment variables. Check R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, and R2_BUCKET_NAME in .env.local."
    );
  }

  return { accountId, accessKeyId, secretAccessKey, bucketName };
}

export function createR2Client() {
  const { accountId, accessKeyId, secretAccessKey } = getR2Config();
  return new S3Client({
    region: "auto",
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
  });
}

export async function createPutPresignedUrl(params: {
  key: string;
  contentType: string;
  expiresInSec?: number;
}) {
  const { bucketName } = getR2Config();
  const client = createR2Client();

  const command = new PutObjectCommand({
    Bucket: bucketName,
    Key: params.key,
    ContentType: params.contentType,
  });

  return getSignedUrl(client, command, {
    expiresIn: params.expiresInSec ?? 900,
  });
}

export async function createGetPresignedUrl(params: {
  key: string;
  expiresInSec?: number;
}) {
  const { bucketName } = getR2Config();
  const client = createR2Client();

  const command = new GetObjectCommand({
    Bucket: bucketName,
    Key: params.key,
  });

  return getSignedUrl(client, command, {
    expiresIn: params.expiresInSec ?? 1800,
  });
}

