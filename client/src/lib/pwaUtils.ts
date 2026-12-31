/** Whether it was opened from the Home Screen, like an app. */
export function isPWA(): boolean {
  return window.matchMedia("(display-mode: standalone)").matches || !!(window.navigator as { standalone?: boolean }).standalone;
}

/** Safari on an iPhone or iPad, where adding to the Home Screen is done by hand. */
export function isIOSSafari(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) && /Safari/.test(navigator.userAgent) && !/CriOS|FxiOS|OPiOS/.test(navigator.userAgent);
}
