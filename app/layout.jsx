import '@fontsource-variable/noto-sans-kr';
import 'katex/dist/katex.min.css';
import './styles.css';
import './motion.css';
import { motionBootScript } from '../components/motion.js';

export const metadata = {
  title: 'QuestionBank · 클래스 학습실',
  description: '클래스에서 시험지와 암기카드를 만들고, 배포하고, 학습하세요.',
  other: { 'page-type': 'software', 'site-kind': 'software' },
};

export default function Layout({ children }) {
  return (
    // data-motion is set by the boot script before React hydrates, so the server never renders it.
    <html lang="ko" data-type="software" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: motionBootScript }} /></head>
      <body>{children}</body>
    </html>
  );
}
