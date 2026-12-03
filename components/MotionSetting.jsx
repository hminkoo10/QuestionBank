'use client';

import { useEffect, useId, useState } from 'react';
import { MOTION_CHOICES, readMotionPreference, saveMotionPreference } from './motion.js';

export function useMotionPreference() {
  const [preference, setPreference] = useState('system');
  useEffect(() => {
    const sync = () => setPreference(readMotionPreference());
    sync();
    window.addEventListener('qb-motion-change', sync);
    return () => window.removeEventListener('qb-motion-change', sync);
  }, []);
  return [preference, saveMotionPreference];
}

// Three-way choice for interface motion; `compact` drops the descriptions for tight panels.
export default function MotionSetting({ compact = false, className = '' }) {
  const [preference, save] = useMotionPreference();
  const name = useId();
  return <fieldset className={`qb-motion-setting ${className}`} data-compact={compact || undefined}>
    <legend>애니메이션</legend>
    <div className="qb-motion-options">
      {MOTION_CHOICES.map(([value, label, hint]) => <label key={value} data-checked={preference === value || undefined}>
        <input type="radio" name={name} value={value} checked={preference === value} onChange={() => save(value)} />
        <span><b>{label}</b>{!compact && <small>{hint}</small>}</span>
      </label>)}
    </div>
  </fieldset>;
}
