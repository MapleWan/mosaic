import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  type GetObjectCommandOutput,
} from '@aws-sdk/client-s3';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface S3Status {
  ready: boolean;
  bucket: string;
  error?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** S3 / 兼容实现（RustFS、MinIO）的「不存在」错误形态不统一，这里统一识别 */
export function isNotFoundError(error: unknown): boolean {
  if (!isRecord(error)) {
    return false;
  }
  if (isRecord(error.$metadata) && error.$metadata.httpStatusCode === 404) {
    return true;
  }
  return (
    error.name === 'NotFound' ||
    error.name === 'NoSuchBucket' ||
    error.name === 'NoSuchKey'
  );
}

/**
 * 对象存储唯一入口。
 *
 * - forcePathStyle + 显式 region：RustFS / MinIO 只支持 path-style
 * - requestChecksumCalculation / responseChecksumValidation = WHEN_REQUIRED：
 *   AWS SDK 新版默认强制 CRC32 校验，RustFS 未完整支持会导致上传失败
 * - bucket 私有：不设置任何 public policy，浏览器只能经 API 代理读取
 * - 启动时 HeadBucket，404 则 CreateBucket；失败只记 error 并由 /health 暴露，
 *   不阻断进程启动（否则一次存储抖动会让整站起不来）
 */
@Injectable()
export class S3Service implements OnModuleInit {
  private readonly logger = new Logger(S3Service.name);
  private readonly client: S3Client;
  private readonly bucket: string;
  private status: S3Status;

  constructor(config: ConfigService) {
    const endpoint = config.get<string>('S3_ENDPOINT');
    const accessKeyId = config.get<string>('S3_ACCESS_KEY');
    const secretAccessKey = config.get<string>('S3_SECRET_KEY');
    this.bucket = config.get<string>('S3_BUCKET') ?? 'maple';

    if (!endpoint || !accessKeyId || !secretAccessKey) {
      // 配置缺失属于部署错误：记录为不可用，由 /health 暴露，避免运行期才 500
      this.logger.error('S3 配置不完整：请检查 S3_ENDPOINT / S3_ACCESS_KEY / S3_SECRET_KEY');
    }

    this.client = new S3Client({
      endpoint,
      region: config.get<string>('S3_REGION') ?? 'us-east-1',
      forcePathStyle: true,
      credentials:
        accessKeyId && secretAccessKey
          ? { accessKeyId, secretAccessKey }
          : undefined,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });

    this.status = {
      ready: false,
      bucket: this.bucket,
      ...(endpoint && accessKeyId && secretAccessKey
        ? {}
        : { error: 'S3 配置不完整' }),
    };
  }

  async onModuleInit(): Promise<void> {
    if (this.status.error) {
      return;
    }

    try {
      await this.ensureBucket();
      this.status = { ready: true, bucket: this.bucket };
      this.logger.log(`对象存储就绪：bucket=${this.bucket}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.status = { ready: false, bucket: this.bucket, error: message };
      this.logger.error(
        `对象存储初始化失败：bucket=${this.bucket}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  /** 供 /health 读取；失败原因不吞掉，直接暴露给探活方 */
  getStatus(): S3Status {
    return { ...this.status };
  }

  async putObject(key: string, body: Buffer, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        ContentLength: body.byteLength,
      }),
    );
  }

  async getObject(key: string): Promise<GetObjectCommandOutput> {
    return this.client.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
      }),
    );
  }

  /** 读取对象全量字节（用于技能文本文件等小对象） */
  async getObjectBuffer(key: string): Promise<Buffer> {
    const output = await this.getObject(key);
    if (!output.Body) {
      return Buffer.alloc(0);
    }
    return Buffer.from(await output.Body.transformToByteArray());
  }

  /** 列出指定前缀下的全部 objectKey（处理分页） */
  async listObjectKeys(prefix: string): Promise<string[]> {
    const keys: string[] = [];
    let continuationToken: string | undefined;
    do {
      const page = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: prefix,
          ...(continuationToken ? { ContinuationToken: continuationToken } : {}),
        }),
      );
      for (const item of page.Contents ?? []) {
        if (item.Key) keys.push(item.Key);
      }
      continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (continuationToken);
    return keys;
  }

  /** 删除指定前缀下的全部对象（分页列举 + 幂等删除） */
  async deletePrefix(prefix: string): Promise<void> {
    const keys = await this.listObjectKeys(prefix);
    await Promise.all(keys.map((key) => this.deleteObject(key)));
  }

  /** 删除对象；对象本就不存在视为成功（幂等） */
  async deleteObject(key: string): Promise<void> {
    try {
      await this.client.send(
        new DeleteObjectCommand({
          Bucket: this.bucket,
          Key: key,
        }),
      );
    } catch (error) {
      if (isNotFoundError(error)) {
        return;
      }
      throw error;
    }
  }

  private async ensureBucket(): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
      return;
    } catch (error) {
      if (!isNotFoundError(error)) {
        throw error;
      }
    }

    try {
      // 不传 ACL / Policy：bucket 保持私有，浏览器一律走 API 代理
      await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
      this.logger.log(`已创建私有 bucket：${this.bucket}`);
    } catch (error) {
      // 并发启动时另一个实例可能刚建好，BucketAlreadyOwnedByYou 视为成功
      if (
        isRecord(error) &&
        (error.name === 'BucketAlreadyOwnedByYou' || error.name === 'BucketAlreadyExists')
      ) {
        return;
      }
      throw error;
    }
  }
}
