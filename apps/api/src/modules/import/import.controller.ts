import {
  BadRequestException,
  Body,
  Controller,
  Post,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import {
  ErrorCode,
  ImportCommitInputSchema,
  type ImportCommitInput,
  type ImportPreviewResult,
  type ImportResult,
  type Viewer,
} from '@maple/shared';
import { z } from 'zod';
import { SessionGuard } from '../../common/auth/session.guard.js';
import { CurrentViewer } from '../../common/auth/current-viewer.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { UploadedFileLike } from '../../common/http/uploaded-file.js';
import {
  decodeMultipartFileName,
  decodeUploadedFileNames,
} from '../../common/http/multipart-file-name.js';
import {
  IMPORT_MAX_FILES,
  IMPORT_MAX_FILE_BYTES,
  ImportService,
} from './import.service.js';

const MARKDOWN_EXTENSION = /\.(md|markdown)$/i;

/** multipart 表单字段：spaceId 必填 */
const PreviewBodySchema = z.object({
  spaceId: z.string().trim().min(1),
});
type PreviewBody = z.infer<typeof PreviewBodySchema>;

/** 只接受 Markdown：非 .md / .markdown 在进入内存缓冲前就拒绝 */
function markdownOnly(
  _req: unknown,
  file: { originalname: string },
  callback: (error: Error | null, acceptFile: boolean) => void,
): void {
  if (MARKDOWN_EXTENSION.test(file.originalname)) {
    callback(null, true);
    return;
  }
  callback(
    new BadRequestException({
      statusCode: 400,
      code: ErrorCode.VALIDATION_ERROR,
      message: `仅支持 .md / .markdown：${decodeMultipartFileName(file.originalname)}`,
    }),
    false,
  );
}

/**
 * Markdown 导入（仅登录用户，目标空间必须是自己的）：
 * - POST /import/preview：解析 + 判重，返回可编辑草稿
 * - POST /import/commit：写入草稿文章（默认 draft + private）
 */
@Controller('import')
export class ImportController {
  constructor(private readonly imports: ImportService) {}

  @Post('preview')
  @UseGuards(SessionGuard)
  @UseInterceptors(
    FilesInterceptor('files', IMPORT_MAX_FILES, {
      limits: { files: IMPORT_MAX_FILES, fileSize: IMPORT_MAX_FILE_BYTES },
      fileFilter: markdownOnly,
    }),
  )
  preview(
    @UploadedFiles() files: UploadedFileLike[] | undefined,
    @Body(new ZodValidationPipe(PreviewBodySchema)) body: PreviewBody,
    @CurrentViewer() viewer: Viewer,
  ): Promise<ImportPreviewResult> {
    return this.imports.preview(decodeUploadedFileNames(files ?? []), body.spaceId, viewer);
  }

  @Post('commit')
  @UseGuards(SessionGuard)
  commit(
    @Body(new ZodValidationPipe(ImportCommitInputSchema)) input: ImportCommitInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<ImportResult> {
    return this.imports.commit(input, viewer);
  }
}
