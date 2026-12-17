import fs from 'node:fs';
import path from 'node:path';
import { env, isAwsS3Configured } from '../config/env.ts';
import { uploadsDir } from '../db/sqlite.ts';
import { signAwsRequest } from '../adapters/aws/awsSigV4.ts';
import { logCloudWatchEvent } from '../adapters/aws/cloudwatchLogger.ts';
import { generateOpaqueToken } from '../utils/crypto.ts';

const ALLOWED_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

export async function storeRoomImage(file: {
  buffer: Buffer;
  mimetype: string;
  originalname: string;
}): Promise<{ url: string; provider: 'aws_s3' | 'local_uploads' }> {
  const ext = ALLOWED_MIME[file.mimetype];
  if (!ext) {
    throw new Error('Only JPEG, PNG, and WebP images are permitted.');
  }

  const safeFilename = `room_${Date.now()}_${generateOpaqueToken(8)}${ext}`;

  if (isAwsS3Configured()) {
    const objectKey = `rooms/${safeFilename}`;
    const host = `${env.s3BucketName}.s3.${env.awsRegion}.amazonaws.com`;
    const reqPath = `/${objectKey}`;
    const headers = signAwsRequest({
      method: 'PUT',
      host,
      path: reqPath,
      region: env.awsRegion,
      service: 's3',
      accessKeyId: env.awsAccessKeyId,
      secretAccessKey: env.awsSecretAccessKey,
      headers: {
        'content-type': file.mimetype,
      },
      body: file.buffer,
    });

    const resp = await fetch(`https://${host}${reqPath}`, {
      method: 'PUT',
      headers,
      body: new Uint8Array(file.buffer),
    });
    if (!resp.ok) {
      const errText = await resp.text();
      logCloudWatchEvent('ERROR', 'S3_UPLOAD_FAILED', { status: resp.status, errText });
      throw new Error('Failed to upload room image to S3.');
    }
    return {
      url: `https://${host}${reqPath}`,
      provider: 'aws_s3',
    };
  }

  // Local uploads storage with strict path confinement check
  const resolvedDest = path.resolve(uploadsDir, safeFilename);
  if (!resolvedDest.startsWith(uploadsDir + path.sep)) {
    throw new Error('Invalid destination path.');
  }
  await fs.promises.writeFile(resolvedDest, file.buffer);
  return {
    url: `/uploads/${safeFilename}`,
    provider: 'local_uploads',
  };
}
