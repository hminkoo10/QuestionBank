'use client';

import { useEffect } from 'react';

const leaveEvent = 'qb:before-workspace-leave';

export function mayLeaveWorkspace() {
  return window.dispatchEvent(new Event(leaveEvent, { cancelable: true }));
}

export function useUnsavedWarning(message, enabled) {
  useEffect(() => {
    if (!enabled) return;
    function warnInWorkspace(event) {
      if (!window.confirm(message)) event.preventDefault();
    }
    function warnBeforeUnload(event) {
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener(leaveEvent, warnInWorkspace);
    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => {
      window.removeEventListener(leaveEvent, warnInWorkspace);
      window.removeEventListener('beforeunload', warnBeforeUnload);
    };
  }, [message, enabled]);
}
