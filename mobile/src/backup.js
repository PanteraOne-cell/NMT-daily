import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

const APP = 'nmt-daily';

/** Offers the progress as a file: the system share sheet on a phone, a download in a browser. */
export async function exportBackup(state, day) {
  const data = JSON.stringify({ app: APP, day, state });
  const name = `nmt-daily-${day}.json`;
  if (Capacitor.isNativePlatform()) {
    const { uri } = await Filesystem.writeFile({ path: name, data, directory: Directory.Cache, encoding: Encoding.UTF8 });
    await Share.share({ title: 'Копія поступу NMT Daily', files: [uri] });
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Returns the saved state as JSON text, or null when the file is not our backup. */
export function parseBackup(text) {
  try {
    const { app, state } = JSON.parse(text);
    return app === APP && state && typeof state.answers === 'object' && state.answers ? JSON.stringify(state) : null;
  } catch {
    return null;
  }
}
