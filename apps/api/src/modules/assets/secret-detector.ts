/**
 * 密钥模式检测：双重防线之一（另一条是 skill 条款）。
 *
 * 命中常见凭据模式时拒收，保护用户不在记忆中泄露敏感信息。
 * 这是记忆类产品的信任生死线（需求 §4.4 原则2）。
 */

export type SecretDetectionResult = {
  detected: boolean;
  patterns: string[];
};

/** 常见凭据正则模式库 */
const SECRET_PATTERNS: Array<{ name: string; regex: RegExp }> = [
  // OpenAI API Key
  { name: 'openai_api_key', regex: /\bsk-[a-zA-Z0-9]{20,}\b/g },
  // OpenAI 新格式 (sk-proj-*)
  { name: 'openai_project_key', regex: /\bsk-proj-[a-zA-Z0-9\-]{20,}\b/g },
  // AWS Access Key ID
  { name: 'aws_access_key', regex: /\bAKIA[0-9A-Z]{16}\b/g },
  // AWS Secret Key (40 chars base64)
  { name: 'aws_secret_key', regex: /\baws_secret_access_key\s*[=:]\s*\S+/gi },
  // GitHub Personal Access Token
  { name: 'github_pat', regex: /\bghp_[a-zA-Z0-9]{36}\b/g },
  // GitHub OAuth
  { name: 'github_oauth', regex: /\bgho_[a-zA-Z0-9]{36}\b/g },
  // GitHub App token
  { name: 'github_app_token', regex: /\b(ghu|ghs|ghr)_[a-zA-Z0-9]{36}\b/g },
  // GitLab PAT
  { name: 'gitlab_pat', regex: /\bglpat-[a-zA-Z0-9\-]{20,}\b/g },
  // Slack token
  { name: 'slack_token', regex: /\bxox[baprs]-[a-zA-Z0-9\-]{10,}\b/g },
  // Google API Key
  { name: 'google_api_key', regex: /\bAIza[a-zA-Z0-9\-_]{35}\b/g },
  // Anthropic API Key
  { name: 'anthropic_api_key', regex: /\bsk-ant-[a-zA-Z0-9\-]{20,}\b/g },
  // 私钥块
  { name: 'private_key_block', regex: /-----BEGIN\s+(RSA\s+|EC\s+|DSA\s+|OPENSSH\s+)?PRIVATE KEY-----/g },
  // 通用 password 赋值（含 JSON / camelCase 形态："password": "xxx"）
  { name: 'password_assignment', regex: /\b(password|passwd|pwd)\b"?\s*[=:]\s*['"]?[^,\s'"]{6,}/gi },
  // 通用 api_key / secret_key / access_token 赋值（含 JSON / camelCase 形态："apiKey": "sk-xxx"）
  { name: 'generic_secret_assignment', regex: /\b(api[_-]?key|apikey|secret[_-]?key|access[_-]?token|auth[_-]?token)\b"?\s*[=:]\s*['"]?[^,\s'"]{8,}/gi },
  // Bearer token（长字符串）
  { name: 'bearer_token', regex: /\bBearer\s+[a-zA-Z0-9\-._~+/]{20,}=*/g },
  // JWT token
  { name: 'jwt_token', regex: /\beyJ[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}\b/g },
  // 数据库连接串
  { name: 'database_url', regex: /\b(postgres|mysql|mongodb|redis):\/\/[^\s]+:[^\s]+@[^\s]+\b/gi },
  // npm token
  { name: 'npm_token', regex: /\bnpm_[a-zA-Z0-9]{36}\b/g },
  // PyPI token
  { name: 'pypi_token', regex: /\bpypi-A[a-zA-Z0-9\-]{50,}\b/g },
  // Shell / .env 环境变量赋值形态（export OPENAI_API_KEY=sk-xxx、AWS_SECRET_ACCESS_KEY=AKIA...、MY_DB_PASSWORD="p@ssw0rd!"）。
  // 标识符整体参与匹配、不用 \b 包前缀——OPENAI_API_KEY 中 _API_KEY 前是 _ 无词边界，\b 会漏检；
  // 值段至少 8 字符且不含空白/逗号，允许首尾引号
  { name: 'env_secret_assignment', regex: /(?:export\s+)?[A-Z][A-Z0-9_]*(?:API_?KEY|SECRET|TOKEN|PASSWORD|PASSWD|ACCESS_?KEY|AUTH_?KEY|PRIVATE_?KEY)\s*=\s*['"]?[^'"\s,]{8,}['"]?/gi },
];

/**
 * 检测文本中是否包含密钥/凭据模式。
 *
 * 返回 detected=true 时附带命中的模式名列表，
 * 供错误响应给出可操作提示（但不回显匹配内容本身）。
 */
export function containsSecret(text: string): SecretDetectionResult {
  const patterns: string[] = [];

  for (const { name, regex } of SECRET_PATTERNS) {
    // 重置 lastIndex（全局正则有状态）
    regex.lastIndex = 0;
    if (regex.test(text)) {
      patterns.push(name);
    }
  }

  return { detected: patterns.length > 0, patterns };
}
