// PWA and native app detection utilities

/**
 * Detects if the app is running in PWA mode
 */
export function isPWA(): boolean {
  // Check if running in standalone mode (PWA installed)
  if (window.matchMedia('(display-mode: standalone)').matches) {
    return true;
  }
  
  // Check for iOS PWA
  if ((window.navigator as any).standalone) {
    return true;
  }
  
  // Check for Android TWA (Trusted Web Activity)
  if (document.referrer.includes('android-app://')) {
    return true;
  }
  
  // Check for various PWA indicators
  if (window.location.search.includes('utm_source=pwa')) {
    return true;
  }
  
  return false;
}

/**
 * Detects if the app is running in a native mobile context
 */
export function isMobileApp(): boolean {
  // Check for common mobile app user agents
  const userAgent = window.navigator.userAgent.toLowerCase();
  
  // Check for Capacitor (if used)
  if (userAgent.includes('capacitor')) {
    return true;
  }
  
  // Check for Cordova/PhoneGap
  if (userAgent.includes('cordova') || userAgent.includes('phonegap')) {
    return true;
  }
  
  return false;
}

/**
 * Checks if the app should skip the landing page
 * Returns true for PWA or native app contexts
 */
export function shouldSkipLanding(): boolean {
  return isPWA() || isMobileApp();
}

/** Safari on an iPhone or iPad, where adding to the Home Screen is done by hand. */
export function isIOSSafari(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) && /Safari/.test(navigator.userAgent) && !/CriOS|FxiOS|OPiOS/.test(navigator.userAgent);
}
