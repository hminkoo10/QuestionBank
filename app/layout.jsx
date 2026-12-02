import '@fontsource-variable/noto-sans-kr';
import 'katex/dist/katex.min.css';
import './styles.css';
import './motion.css';

export const metadata = {
  title: 'QuestionBank · 클래스 학습실',
  description: '클래스에서 시험지와 암기카드를 만들고, 배포하고, 학습하세요.',
  other: { 'page-type': 'software', 'site-kind': 'software' },
};

export default function Layout({ children }) {
  return (
    <html lang="ko" data-type="software">
      <body>{children}</body>
    </html>
  );
}
