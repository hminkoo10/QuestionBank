import { routes as accountsRoutes } from '../../../lib/accounts.js';
import { routes as assistantRoutes } from '../../../lib/ai-assistant.js';
import { routes as aiLogRoutes } from '../../../lib/ai-log.js';
import { routes as classNoticeRoutes } from '../../../lib/class-notices.js';
import { query, HttpError } from '../../../lib/db.js';
import { routes as examsRoutes } from '../../../lib/exams.js';
import { routes as materialsRoutes } from '../../../lib/materials.js';
import { routes as mcpRoutes } from '../../../lib/mcp.js';
import { routes as noticeRoutes } from '../../../lib/site-notices.js';
import { storageQuotaError } from '../../../lib/storage-quota.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function handle(request, context) {
  const { parts } = await context.params;
  const ctx = { request };
  try {
    if (parts.length === 1 && parts[0] === 'health' && request.method === 'GET') {
      const { rows: [status] } = await query(
        `SELECT to_regclass('public.users') IS NOT NULL
          AND to_regclass('public.exam_attempts') IS NOT NULL
          AND to_regclass('public.class_materials') IS NOT NULL
          AND to_regclass('public.exam_documents') IS NOT NULL AS configured`
      );
      return Response.json({ ok: status.configured, release: process.env.QB_RELEASE ?? 'development' }, {
        status: status.configured ? 200 : 503,
        headers: { 'Cache-Control': 'no-store' },
      });
    }

    // Browsers must originate mutations on this application. Bearer-token MCP
    // clients use a separate endpoint and never authenticate mutations via cookies.
    const mutation = !['GET', 'HEAD', 'OPTIONS'].includes(request.method);
    if (mutation && parts.join('/') !== 'mcp') {
      const origin = request.headers.get('origin');
      const expectedOrigin = new URL(process.env.APP_ORIGIN || request.url).origin;
      if (origin !== expectedOrigin) throw new HttpError(403, '허용되지 않은 요청입니다.');
    }

    for (const route of [mcpRoutes, assistantRoutes, aiLogRoutes, noticeRoutes, classNoticeRoutes, examsRoutes, materialsRoutes, accountsRoutes]) {
      const response = await route(ctx, parts);
      if (response) {
        response.headers.set('Cache-Control', 'no-store');
        return response;
      }
    }
    throw new HttpError(404, '요청한 페이지를 찾을 수 없습니다.');
  } catch (error) {
    const failure = storageQuotaError(error) ?? error;
    if (!(failure instanceof HttpError)) {
      console.error('QuestionBank API error', { method: request.method, scope: parts[0], code: error.code });
    }
    const status = failure instanceof HttpError ? failure.status : (parts[0] === 'health' ? 503 : 500);
    const message = failure instanceof HttpError ? failure.message : '요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.';
    return Response.json({ error: message }, { status, headers: { 'Cache-Control': 'no-store' } });
  }
}

export { handle as GET, handle as POST, handle as PATCH, handle as PUT, handle as DELETE };
