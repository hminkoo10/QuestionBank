import { HttpError } from './db.js';
import { rateLimit } from './rate-limit.js';

export function rateLimitStorage(userId) {
  return rateLimit(`storage-write:${userId}`, 30, 600);
}

const errors = {
  qb_storage_global_bytes: [507, '서비스 저장 공간 한도에 도달했습니다. 관리자에게 알려 주세요.'],
  qb_storage_account_bytes: [409, '계정의 저장 공간 한도에 도달했습니다. 사용하지 않는 자료나 파일을 삭제해 주세요.'],
  qb_storage_account_items: [409, '계정에서 만들 수 있는 자료와 시험 수 한도에 도달했습니다. 필요 없는 항목을 삭제해 주세요.'],
};

export function storageQuotaError(error) {
  const limit = error?.code === 'P0001' && Object.hasOwn(errors, error.constraint) && errors[error.constraint];
  return limit ? new HttpError(...limit) : null;
}
