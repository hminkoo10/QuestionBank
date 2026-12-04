// A class's look on its card and page: an icon for its subject and a color. A teacher may pick
// both; otherwise the subject is guessed from the class's name (and then its description), and
// the color follows the subject. Shared by the server (to check what is saved) and the browser.

export const CLASS_COLORS = {
  navy: { label: '남색', ink: '#274b83', soft: '#e8eef8' },
  blue: { label: '파랑', ink: '#1f62b8', soft: '#e3eefb' },
  teal: { label: '청록', ink: '#127475', soft: '#ddf1ef' },
  green: { label: '초록', ink: '#2c7a47', soft: '#e3f3e8' },
  olive: { label: '연두', ink: '#5f7419', soft: '#eef3dc' },
  amber: { label: '주황', ink: '#a35b06', soft: '#fcefdc' },
  red: { label: '빨강', ink: '#b23a3a', soft: '#fae6e4' },
  pink: { label: '분홍', ink: '#b0356f', soft: '#f9e4ee' },
  violet: { label: '보라', ink: '#6943b0', soft: '#efe8fa' },
  brown: { label: '갈색', ink: '#86532f', soft: '#f3eae1' },
  slate: { label: '회색', ink: '#4a5668', soft: '#eaedf1' },
};

// In the order the subject picker lists them. The longest of these words found in a class's name
// decides its subject (영문법 is English, though it holds 문법).
export const CLASS_SUBJECTS = [
  { key: 'korean', label: '국어', color: 'red', words: ['국어', '문학', '독서', '화법', '작문', '언어와 매체', '언매', '화작', '문법', '고전'] },
  { key: 'math', label: '수학', color: 'blue', words: ['수학', '미적분', '확률과 통계', '확통', '기하', '대수', '수1', '수2', '수Ⅰ', '수Ⅱ', '산수', 'math', 'calculus'] },
  { key: 'english', label: '영어', color: 'violet', words: ['영어', '영단어', '영문법', '토익', '토플', '텝스', 'english', 'toeic', 'toefl'] },
  { key: 'science', label: '과학', color: 'green', words: ['과학', '물리', '화학', '생명', '생물', '지구과학', '지학', 'science', 'physics', 'chemistry', 'biology'] },
  { key: 'social', label: '사회', color: 'amber', words: ['사회', '지리', '윤리', '경제', '정치', '법과', '사문', '생윤', '윤사', '도덕'] },
  { key: 'history', label: '역사', color: 'brown', words: ['역사', '한국사', '세계사', '동아시아사', 'history'] },
  { key: 'computing', label: '정보', color: 'teal', words: ['정보', '코딩', '프로그래밍', '알고리즘', '파이썬', '자바', '컴퓨터', 'python', 'java', 'coding', 'programming'] },
  { key: 'languages', label: '제2외국어·한문', color: 'olive', words: ['한문', '일본어', '중국어', '독일어', '프랑스어', '스페인어', '러시아어', '아랍어', '베트남어', '제2외국어'] },
  { key: 'music', label: '음악', color: 'pink', words: ['음악', '합창', '악기', 'music'] },
  { key: 'art', label: '미술', color: 'pink', words: ['미술', '디자인', '드로잉', '회화'] },
  { key: 'sports', label: '체육', color: 'amber', words: ['체육', '운동', '스포츠'] },
  { key: 'general', label: '기타', color: 'navy', words: [] },
];

const subjects = Object.fromEntries(CLASS_SUBJECTS.map(subject => [subject.key, subject]));

export function guessSubject(...texts) {
  for (const text of texts) {
    const value = String(text ?? '').toLowerCase();
    if (!value) continue;
    let found = null;
    for (const subject of CLASS_SUBJECTS) {
      for (const word of subject.words) {
        if (value.includes(word.toLowerCase()) && word.length > (found?.length ?? 0)) found = { key: subject.key, length: word.length };
      }
    }
    if (found) return found.key;
  }
  return 'general';
}

// What a class shows: the chosen subject and color, or those guessed for it.
export function classTheme({ name = '', description = '', subject = null, color = null } = {}) {
  const key = subjects[subject] ? subject : guessSubject(name, description);
  const tone = CLASS_COLORS[color] ? color : subjects[key].color;
  return { subject: key, subjectLabel: subjects[key].label, color: tone, ...CLASS_COLORS[tone], chosenSubject: Boolean(subjects[subject]), chosenColor: Boolean(CLASS_COLORS[color]) };
}

// What a form sent: '' (or nothing) means "guess it", stored as null.
export function themeField(value, kind) {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const known = kind === 'subject' ? subjects : CLASS_COLORS;
  return typeof value === 'string' && Object.hasOwn(known, value) ? value : false;
}
