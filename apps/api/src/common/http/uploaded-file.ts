/**
 * 上传文件的最小结构（multer memoryStorage 产物）。
 *
 * 项目未安装 @types/multer，这里用结构化类型描述实际用到的字段，
 * 运行时仍是 multer 的实现，避免为几个字段引入额外类型包。
 */
export interface UploadedFileLike {
  fieldname: string;
  originalname: string;
  encoding: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}
