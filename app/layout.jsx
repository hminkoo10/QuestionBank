import '@fontsource-variable/noto-sans-kr';
import 'katex/dist/katex.min.css';
import './styles.css';
import './motion.css';
import { motionBootScript } from '../components/motion.js';
import { installBootScript } from '../components/installApp.js';

export const metadata = {
  title: '문제은행',
  description: '클래스에서 시험지와 암기카드를 만들고, 배포하고, 학습하세요.',
  applicationName: '문제은행',
  // Added to an iPhone or iPad home screen, the site opens as an app of its own.
  appleWebApp: { capable: true, title: '문제은행', statusBarStyle: 'default' },
  // Numbers in questions and answers stay text: iOS would otherwise make them phone links.
  formatDetection: { telephone: false, email: false, address: false },
  other: { 'page-type': 'software', 'site-kind': 'software' },
};

export const viewport = { themeColor: '#ffffff' };

// The service worker only runs in built apps: in development it would get in the way of reloads.
const installScript = installBootScript(process.env.NODE_ENV === 'production');

export default function Layout({ children }) {
  return (
    // data-motion is set by the boot script before React hydrates, so the server never renders it.
    <html lang="ko" data-type="software" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: motionBootScript }} />
        <script dangerouslySetInnerHTML={{ __html: installScript }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
