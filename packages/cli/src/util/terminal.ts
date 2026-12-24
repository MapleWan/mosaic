/**
 * 终端交互与输出工具：统一中文提示风格，仅用 Node 原生 readline。
 */
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';

/** 普通信息输出 */
export function info(message: string): void {
  stdout.write(`${message}\n`);
}

/** 成功输出（带 ✓ 前缀） */
export function success(message: string): void {
  stdout.write(`✓ ${message}\n`);
}

/** 警告输出（带 ! 前缀，走 stderr） */
export function warn(message: string): void {
  process.stderr.write(`! ${message}\n`);
}

/** 错误输出（带 ✗ 前缀，走 stderr） */
export function error(message: string): void {
  process.stderr.write(`✗ ${message}\n`);
}

/**
 * 交互式提问（明文回显）。
 * @param question 提示语
 * @param defaultValue 直接回车时采用的默认值
 */
export async function prompt(question: string, defaultValue?: string): Promise<string> {
  const rl = createInterface({ input: stdin, output: stdout });
  try {
    const suffix = defaultValue ? `（默认 ${defaultValue}）` : '';
    const answer = (await rl.question(`${question}${suffix}: `)).trim();
    return answer || (defaultValue ?? '');
  } finally {
    rl.close();
  }
}

/**
 * 交互式提问（隐藏回显，用于 token 等敏感输入）。
 *
 * readline 无原生隐藏能力，这里临时挂一个 stdin data 监听，
 * 手动把回显替换为 *，回车时结束。
 */
export async function promptSecret(question: string): Promise<string> {
  return new Promise((resolve) => {
    stdout.write(`${question}: `);
    let value = '';
    const finish = (): void => {
      stdin.removeListener('data', onData);
      if (stdin.isTTY) {
        stdin.setRawMode?.(false);
      }
      stdin.pause();
      stdout.write('\n');
      resolve(value);
    };
    const onData = (chunk: Buffer): void => {
      const text = chunk.toString('utf8');
      for (const ch of text) {
        if (ch === '\n' || ch === '\r' || ch === '\u0004') {
          finish();
          return;
        }
        if (ch === '\u0003') {
          // Ctrl+C：与 shell 一致，以 130 退出
          stdin.removeListener('data', onData);
          if (stdin.isTTY) {
            stdin.setRawMode?.(false);
          }
          stdout.write('\n');
          process.exit(130);
        }
        if (ch === '\u007f' || ch === '\b') {
          // 退格
          if (value.length > 0) {
            value = value.slice(0, -1);
            stdout.write('\b \b');
          }
          continue;
        }
        value += ch;
        stdout.write('*');
      }
    };
    if (stdin.isTTY) {
      stdin.setRawMode?.(true);
    }
    stdin.resume();
    stdin.on('data', onData);
  });
}
