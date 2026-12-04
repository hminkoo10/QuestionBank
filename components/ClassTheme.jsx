'use client'

import { useState } from 'react'
import { BookOpen, BookOpenText, CodeXml, Dumbbell, FlaskConical, Globe, Landmark, Languages, Music, Palette, ScrollText, Sigma } from 'lucide-react'
import { CLASS_COLORS, CLASS_SUBJECTS, classTheme } from '../lib/class-themes.js'

// The icons for the subjects in lib/class-themes.js.
const icons = {
  korean: BookOpenText, math: Sigma, english: Languages, science: FlaskConical, social: Globe, history: Landmark,
  computing: CodeXml, languages: ScrollText, music: Music, art: Palette, sports: Dumbbell, general: BookOpen,
}

// The class's colors for its card or page; children read them as --class-ink and --class-soft.
export function themeStyle(classroom) {
  const theme = classTheme(classroom)
  return { '--class-ink': theme.ink, '--class-soft': theme.soft }
}

export function ClassIcon({ classroom, size = 22, strokeWidth = 1.8 }) {
  const Icon = icons[classTheme(classroom).subject] ?? BookOpen
  return <Icon size={size} strokeWidth={strokeWidth} aria-hidden="true" />
}

// The subject and color fields of the class forms, read with the rest of the form (FormData):
// an empty value lets the app pick from the class's name. The preview shows what students see.
export function ClassThemeFields({ name = '', subject = null, color = null }) {
  const [chosen, setChosen] = useState({ subject: subject ?? '', color: color ?? '' })
  const theme = classTheme({ name, subject: chosen.subject || null, color: chosen.color || null })
  const guessed = classTheme({ name })
  return <fieldset className="qb-theme-fields">
    <legend>과목과 색</legend>
    <div className="qb-theme-row">
      <span className="qb-theme-preview" style={{ '--class-ink': theme.ink, '--class-soft': theme.soft }} aria-hidden="true">
        <ClassIcon classroom={{ name, subject: theme.subject }} size={22} />
      </span>
      <label className="qb-theme-subject">과목
        <select name="subject" value={chosen.subject} onChange={event => setChosen(value => ({ ...value, subject: event.target.value }))}>
          <option value="">자동 · 이름으로 찾기{name ? ` (${guessed.subjectLabel})` : ''}</option>
          {CLASS_SUBJECTS.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
        </select>
      </label>
    </div>
    <div className="qb-theme-colors" role="radiogroup" aria-label="클래스 색">
      <label className="qb-theme-swatch qb-theme-swatch-auto" title="과목에 맞는 색">
        <input type="radio" name="color" value="" checked={!chosen.color} onChange={() => setChosen(value => ({ ...value, color: '' }))} />
        <span style={{ '--swatch': CLASS_COLORS[classTheme({ name, subject: chosen.subject || null }).color].ink }} aria-hidden="true" />
        과목 색
      </label>
      {Object.entries(CLASS_COLORS).map(([key, item]) => <label key={key} className="qb-theme-swatch" title={item.label}>
        <input type="radio" name="color" value={key} checked={chosen.color === key} onChange={() => setChosen(value => ({ ...value, color: key }))} aria-label={item.label} />
        <span style={{ '--swatch': item.ink }} aria-hidden="true" />
      </label>)}
    </div>
  </fieldset>
}
