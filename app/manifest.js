// Lets phones, tablets and computers install QuestionBank as an app with its own icon and name
// (the service worker in app/sw.js/route.js and components/InstallApp.jsx do the rest).
// The icon files next to this one are drawn by scripts/icons.mjs.
export default function manifest() {
  return {
    id: '/',
    name: 'QuestionBank · 클래스 학습실',
    short_name: 'QuestionBank',
    description: '클래스에서 시험지와 암기카드를 만들고, 배포하고, 학습하세요.',
    lang: 'ko',
    dir: 'ltr',
    categories: ['education'],
    start_url: '/',
    scope: '/',
    // Opens without the browser's bars; tablets turn freely between portrait and landscape.
    display: 'standalone',
    orientation: 'any',
    background_color: '#f6f5f3',
    theme_color: '#ffffff',
    icons: [
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' },
      { src: '/icon1.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon2.png', sizes: '512x512', type: 'image/png' },
      { src: '/apple-icon.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
