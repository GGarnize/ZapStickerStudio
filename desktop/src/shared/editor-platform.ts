import type { DesktopApi } from './contracts.ts';

export type EditorPlatform = Pick<DesktopApi,
  'pickVideo' | 'preparePlayback' | 'prepareAuxiliary' | 'saveProject' | 'openProject' |
  'startExport' | 'cancelExport' | 'onExportProgress'> & {
  desktop?: DesktopApi;
  dispose?(): void;
};

export function desktopPlatform(api: DesktopApi): EditorPlatform {
  return { ...api, desktop: api };
}
