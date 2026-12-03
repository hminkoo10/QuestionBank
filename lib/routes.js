// The app's addresses. Every screen has a path of its own, so a refresh or a shared link is
// drawn by the server on the right screen instead of starting from the class list.
//   /                                          내 클래스
//   /discover  /admin  /mcp  /account          the other pages
//   /classes/:class                            a class's exams
//   /classes/:class/exams/:exam                an exam
//   /classes/:class/exams/:exam/attempts/:id   an attempt or its results
//   /classes/:class/materials[/:material]      learning materials
//   /classes/:class/people  /classes/:class/settings
// Shared by the server page and the browser, so it imports nothing.

export const pages = ['classes', 'discover', 'admin', 'mcp', 'account'];
export const classTabs = ['exams', 'materials', 'people', 'settings'];
export const homeRoute = Object.freeze({ page: 'classes', class: null, tab: 'exams', exam: null, attempt: null, material: null });

const idPattern = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const isId = value => typeof value === 'string' && idPattern.test(value);

// A path (or its segments) to a route, or null when no screen has that address.
export function parseRoute(path) {
  const parts = (Array.isArray(path) ? path : String(path).split('/')).filter(Boolean);
  if (!parts.length) return { ...homeRoute };
  if (parts.length === 1 && parts[0] !== 'classes' && pages.includes(parts[0])) return { ...homeRoute, page: parts[0] };
  const [root, classId, tab, item, sub, subItem, ...rest] = parts;
  if (root !== 'classes' || !isId(classId) || rest.length) return null;
  const route = { ...homeRoute, class: classId };
  if (!tab) return route;
  if (tab === 'exams') {
    if (!item) return sub ? null : route;
    if (!isId(item)) return null;
    if (!sub) return { ...route, exam: item };
    return sub === 'attempts' && isId(subItem) ? { ...route, exam: item, attempt: subItem } : null;
  }
  if (tab === 'materials') {
    if (sub) return null;
    if (!item) return { ...route, tab };
    return isId(item) ? { ...route, tab, material: item } : null;
  }
  return (tab === 'people' || tab === 'settings') && !item ? { ...route, tab } : null;
}

export function routePath(route) {
  if (!route.class) return route.page && route.page !== 'classes' ? `/${route.page}` : '/';
  const base = `/classes/${route.class}`;
  if (route.tab === 'materials') return `${base}/materials${route.material ? `/${route.material}` : ''}`;
  if (route.tab === 'people' || route.tab === 'settings') return `${base}/${route.tab}`;
  if (!route.exam) return base;
  return `${base}/exams/${route.exam}${route.attempt ? `/attempts/${route.attempt}` : ''}`;
}

// Earlier addresses kept the screen in the query string (/?class=…&tab=…&exam=…).
export function legacyPath(query) {
  const value = name => typeof query[name] === 'string' ? query[name] : null;
  const classId = isId(value('class')) ? value('class') : null;
  const material = isId(value('material')) ? value('material') : null;
  const exam = isId(value('exam')) ? value('exam') : null;
  const tab = classTabs.includes(value('tab')) ? value('tab') : material ? 'materials' : 'exams';
  const path = routePath({
    ...homeRoute,
    page: pages.includes(value('page')) ? value('page') : 'classes',
    class: classId,
    tab,
    exam: tab === 'exams' ? exam : null,
    attempt: tab === 'exams' && exam && isId(value('attempt')) ? value('attempt') : null,
    material: tab === 'materials' ? material : null,
  });
  const invite = value('invite');
  return invite ? `${path}?${new URLSearchParams({ invite })}` : path;
}
