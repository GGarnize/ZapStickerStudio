/// <reference types="vite/client" />
import type { DesktopApi } from './shared/contracts';
declare global {
  const __ZSS_ELECTRON__: boolean;
  const __ZSS_MOBILE__: boolean;
  const __ZSS_WEB_DELIVERY_BASE__: string;
  interface Window { zapSticker: DesktopApi }
}
export {};
