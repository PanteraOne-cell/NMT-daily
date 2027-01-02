const svg = (body) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const icons = {
  today: svg('<rect x="4" y="4" width="16" height="16" rx="2"/><path d="m8.5 8.5 7 7m0-7-7 7"/>'),
  subjects: svg('<path d="M5 4.5h11a3 3 0 0 1 3 3V20H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h11"/>'),
  mistakes: svg('<path d="M4 12a8 8 0 1 0 2.6-5.9"/><path d="M4 4v4.5h4.5"/>'),
  progress: svg('<path d="M5 20v-6m7 6V4m7 16v-9"/>'),
  close: svg('<path d="m6 6 12 12M18 6 6 18"/>'),
  back: svg('<path d="m14.5 5-7 7 7 7"/>'),
  next: svg('<path d="m9.5 5 7 7-7 7"/>'),
};
