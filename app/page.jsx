import { headers } from 'next/headers';
import Workspace from '../components/Workspace.jsx';
import { currentUser, signupApproval } from '../lib/accounts.js';

export const dynamic = 'force-dynamic';

export default async function Page() {
  const requestHeaders = await headers();
  let initialUser;
  try {
    initialUser = await currentUser({ headers: requestHeaders });
  } catch (error) {
    console.error('QuestionBank could not read the initial session', { code: error?.code });
  }
  return <Workspace initialUser={initialUser} signupApproval={signupApproval()} />;
}
