import { BadRequestException } from '@nestjs/common';
import { ErrorCode } from '@maple/shared';

/** 单次最多导入的文件数 */
export const IMPORT_MAX_FILES = 50;
/** 单个 Markdown 上限 1MB：全文都在内存里解析，不放大单文件上限 */
export const IMPORT_MAX_FILE_BYTES = 1 * 1024 * 1024;
/** 整批文件总字节上限 8MB：防止 50 × 1MB 同时驻留内存 */
export const IMPORT_MAX_TOTAL_BYTES = 8 * 1024 * 1024;

const MARKDOWN_EXTENSION = /\.(md|markdown)$/i;

export interface ImportFileSize {
  originalname: string;
  size: number;
}

/**
 * 导入文件批次校验（纯函数，便于单测）：
 * 数量 → 扩展名 → 单文件上限 → 整批总量二次校验。
 * 任何一项不通过都抛 400 VALIDATION_ERROR，绝不让超限批次进入解析。
 */
export function assertImportFileBatch(files: ImportFileSize[]): void {
  if (files.length === 0) {
    throw new BadRequestException({
      statusCode: 400,
      code: ErrorCode.VALIDATION_ERROR,
      message: '请至少上传一个 Markdown 文件',
    });
  }
  if (files.length > IMPORT_MAX_FILES) {
    throw new BadRequestException({
      statusCode: 400,
      code: ErrorCode.VALIDATION_ERROR,
      message: `一次最多导入 ${IMPORT_MAX_FILES} 个文件`,
    });
  }
  for (const file of files) {
    if (!MARKDOWN_EXTENSION.test(file.originalname)) {
      throw new BadRequestException({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: `仅支持 .md / .markdown：${file.originalname}`,
      });
    }
    if (file.size > IMPORT_MAX_FILE_BYTES) {
      throw new BadRequestException({
        statusCode: 400,
        code: ErrorCode.VALIDATION_ERROR,
        message: `单个文件不能超过 1MB：${file.originalname}`,
      });
    }
  }

  // 单文件通过后再卡总量：拦截器可能已把全部文件读进内存，这里尽早报错
  const totalSize = files.reduce((sum, file) => sum + file.size, 0);
  if (totalSize > IMPORT_MAX_TOTAL_BYTES) {
    throw new BadRequestException({
      statusCode: 400,
      code: ErrorCode.VALIDATION_ERROR,
      message: `单次导入总大小不能超过 8MB（当前 ${(totalSize / 1024 / 1024).toFixed(1)}MB），请分批导入`,
    });
  }
}
