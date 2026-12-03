'use client';

import { useState } from 'react';

const allowed = /^\d{0,5}(?:\.\d{0,2})?$/;
const format = value => (Number.isFinite(value) ? String(value) : '');

// A box for points such as 2.5 or 0.25. It keeps what is being typed ("2.", or an empty
// box) instead of snapping back to the last number, reads a comma as the decimal point,
// allows two decimal places, and reports only complete numbers through onValue.
export default function DecimalInput({ value, onValue, min, max, onBlur, ...props }) {
  const [text, setText] = useState(() => format(value));
  const [shown, setShown] = useState(value);
  // Follow a value changed from outside, such as another question or an imported key.
  if (!Object.is(value, shown)) {
    setShown(value);
    if (text === '' || Number(text) !== value) setText(format(value));
  }
  const number = text === '' ? NaN : Number(text);
  const invalid = Number.isFinite(number) && ((min != null && number < min) || (max != null && number > max));
  return <input {...props} type="text" inputMode="decimal" autoComplete="off" value={text} aria-invalid={invalid || undefined}
    onChange={event => {
      const next = event.target.value.replace(',', '.').trim();
      if (!allowed.test(next)) return;
      setText(next);
      const parsed = Number(next);
      if (next !== '' && next !== '.' && Number.isFinite(parsed)) onValue(parsed);
    }}
    onBlur={event => {
      // An empty or half-typed box falls back to the value that is actually kept.
      if (text === '' || text.endsWith('.') || Number(text) !== value) setText(format(value));
      onBlur?.(event);
    }} />;
}
