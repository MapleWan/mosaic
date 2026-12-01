import { describe, expect, it } from 'vitest';
import {
  decodeMultipartFileName,
  decodeUploadedFileNames,
} from './multipart-file-name.js';
import type { UploadedFileLike } from './uploaded-file.js';

/** 模拟 busboy 默认 latin1 解码产出的 mojibake */
function mojibake(name: string): string {
  return Buffer.from(name, 'utf8').toString('latin1');
}

describe('decodeMultipartFileName：还原 busboy latin1 文件名', () => {
  it('中文文件名 mojibake 还原为真实名字', () => {
    const name = '【哲风壁纸】冬日-墨镜-宠物.jpg';
    expect(decodeMultipartFileName(mojibake(name))).toBe(name);
  });

  it('含空格与混合字符的中文名同样还原', () => {
    const name = '封面 图 (1).png';
    expect(decodeMultipartFileName(mojibake(name))).toBe(name);
  });

  it('纯 ASCII 文件名原样通过', () => {
    expect(decodeMultipartFileName('cover-01.jpg')).toBe('cover-01.jpg');
  });

  it('本来就正确的中文名不会被二次解码破坏', () => {
    expect(decodeMultipartFileName('冬日-墨镜.jpg')).toBe('冬日-墨镜.jpg');
  });

  it('latin1 字节流不是合法 UTF-8 时保持原样', () => {
    // 0xE9 单独出现不是合法 UTF-8 序列（真实 latin1 文件名场景）
    expect(decodeMultipartFileName('caf\xe9.jpg')).toBe('caf\xe9.jpg');
  });

  it('空字符串安全返回', () => {
    expect(decodeMultipartFileName('')).toBe('');
  });
});

describe('decodeUploadedFileNames：批量还原且保留其余字段', () => {
  it('逐个还原 originalname，buffer 等字段不变', () => {
    const buffer = Buffer.from('fake');
    const files: UploadedFileLike[] = [
      {
        fieldname: 'files',
        originalname: mojibake('冬日.jpg'),
        encoding: '7bit',
        mimetype: 'image/jpeg',
        size: 4,
        buffer,
      },
      {
        fieldname: 'files',
        originalname: 'plain.png',
        encoding: '7bit',
        mimetype: 'image/png',
        size: 4,
        buffer,
      },
    ];

    const decoded = decodeUploadedFileNames(files);
    expect(decoded[0]?.originalname).toBe('冬日.jpg');
    expect(decoded[1]?.originalname).toBe('plain.png');
    expect(decoded[0]?.buffer).toBe(buffer);
    expect(decoded[0]?.mimetype).toBe('image/jpeg');
    // 不修改入参
    expect(files[0]?.originalname).toBe(mojibake('冬日.jpg'));
  });
});