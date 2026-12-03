import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import Workspace from '../../components/Workspace.jsx';
import { currentUser, requireClass, signupApproval } from '../../lib/accounts.js';
import { HttpError } from '../../lib/db.js';
import { legacyPath, parseRoute } from '../../lib/routes.js';

export const dynamic = 'force-dynamic';

// Every screen of the app is drawn here from its path (lib/routes.js). The class a path names is
// read on the server too, so a refresh opens that class at once instead of passing through the list.
export default async function Page({ params, searchParams }) {
  const { path = [] } = await params;
  const query = await searchParams;
  if (!path.length && (query.class || query.page)) redirect(legacyPath(query));
  const route = parseRoute(path);
  if (!route) notFound();

  const requestHeaders = await headers();
  let initialUser;
  try {
    initialUser = await currentUser({ headers: requestHeaders });
  } catch (error) {
    console.error('QuestionBank could not read the initial session', { code: error?.code });
  }

  let initialClass = null;
  if (route.class && initialUser && !initialUser.mustChangePassword) {
    try {
      // Sent the way the API sends it, so dates arrive as strings as they do from /api/classes/:id.
      initialClass = JSON.parse(JSON.stringify(await requireClass(initialUser, route.class)));
    } catch (error) {
      // The browser asks again and shows why the class could not be opened.
      if (!(error instanceof HttpError)) console.error('QuestionBank could not read the class for the page', { code: error?.code });
    }
  }
  return <Workspace initialUser={initialUser} initialRoute={route} initialClass={initialClass} signupApproval={signupApproval()} />;
}
