const failures = {
  INVALID_REQUEST: [400, '请求格式不正确。'],
  INVALID_HISTORY: [400, '棋局历史含非法着法，或对局已经结束。'],
  FORBIDDEN: [403, '仅允许本机同源访问。'],
  NOT_FOUND: [404, '未找到对应资源。'],
  REVISION_CONFLICT: [409, '棋局已在其他会话更新，请重新载入。'],
  BODY_TOO_LARGE: [413, '请求体不能超过 64 KiB。'],
  UNSUPPORTED_MEDIA_TYPE: [415, '请使用 application/json。'],
  ENGINE_BUSY: [429, 'KataGo 正在处理上一手，请稍后重试。'],
  ENGINE_RESULT_INVALID: [502, 'KataGo 未返回可用着法，请重试。'],
  GAMES_UNAVAILABLE: [503, '棋局存档暂不可用。'],
  ENGINE_UNAVAILABLE: [503, 'KataGo 尚未就绪或正在重启，请稍后重试。'],
  HUMAN_MODEL_UNAVAILABLE: [503, 'KataGo Human SL 模型未就绪或未配置，拟人棋力暂不可用。'],
  ENGINE_TIMEOUT: [504, 'KataGo 应手超时，请重试。'],
  INTERNAL_ERROR: [500, '本地服务异常，请重试。'],
} as const;

type FailureCode = keyof typeof failures;

export class ServiceError extends Error {
  readonly status: number;
  constructor(readonly code: FailureCode) {
    const [status, message] = failures[code];
    super(message);
    this.status = status;
  }
}
