import assert from 'node:assert/strict';
import test from 'node:test';
import { homeRoute, legacyPath, parseRoute, routePath } from '../lib/routes.js';

const classId = '0f67c5fe-bfbc-43dd-9378-8fa4f8fe7b32';
const exam = 'd9edb192-0d0e-4a8f-9d1b-2a7f6e0c1b11';
const attempt = '6b1c3c56-8f0e-4b8e-9a51-0f1c2d3e4f50';
const material = 'a3e1f0c2-7d6b-4c5a-8e9f-102938475665';

test('every screen has a path that reads back to the same route', () => {
  const routes = [
    homeRoute,
    { ...homeRoute, page: 'discover' },
    { ...homeRoute, page: 'mcp' },
    { ...homeRoute, class: classId },
    { ...homeRoute, class: classId, exam },
    { ...homeRoute, class: classId, exam, attempt },
    { ...homeRoute, class: classId, tab: 'materials' },
    { ...homeRoute, class: classId, tab: 'materials', material },
    { ...homeRoute, class: classId, tab: 'people' },
    { ...homeRoute, class: classId, tab: 'settings' },
  ];
  for (const route of routes) assert.deepEqual(parseRoute(routePath(route)), route);
  assert.equal(routePath({ ...homeRoute, class: classId, tab: 'materials', material }), `/classes/${classId}/materials/${material}`);
  assert.equal(routePath({ ...homeRoute, class: classId, exam, attempt }), `/classes/${classId}/exams/${exam}/attempts/${attempt}`);
  assert.deepEqual(parseRoute(['classes', classId, 'exams']), { ...homeRoute, class: classId });
});

test('paths that name no screen are rejected', () => {
  for (const path of ['/classes', '/classes/abc', `/classes/${classId}/unknown`, `/classes/${classId}/materials/x`,
    `/classes/${classId}/people/${exam}`, `/classes/${classId}/exams/${exam}/results`, '/login', '/classes/../admin',
    `/classes/${classId}/materials/${material}/extra`]) {
    assert.equal(parseRoute(path), null, path);
  }
});

test('old query-string addresses lead to their paths', () => {
  assert.equal(legacyPath({ class: classId, tab: 'materials', material }), `/classes/${classId}/materials/${material}`);
  assert.equal(legacyPath({ class: classId, exam, attempt }), `/classes/${classId}/exams/${exam}/attempts/${attempt}`);
  assert.equal(legacyPath({ class: classId, material }), `/classes/${classId}/materials/${material}`);
  assert.equal(legacyPath({ page: 'discover' }), '/discover');
  assert.equal(legacyPath({ page: 'nope', class: 'not-an-id' }), '/');
  assert.equal(legacyPath({ class: classId, invite: 'abc' }), `/classes/${classId}?invite=abc`);
});
