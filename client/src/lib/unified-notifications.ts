/**
 * Unified Notification System
 * Handles both PWA push notifications and web browser notifications
 * Based on environment detection and user preferences
 */

import { pwaDetection, PWAEnvironment } from './pwa-detection';

export interface NotificationOptions {
  title: string;
  body: string;
  icon?: string;
  badge?: string;
  tag?: string;
  data?: any;
  requireInteraction?: boolean;
  vibrate?: number[];
  silent?: boolean;
}

export type NotificationType = 'message' | 'chore' | 'expense' | 'calendar' | 'household';

export interface NotificationSettings {
  enabled: boolean;
  types: {
    message: boolean;
    chore: boolean;
    expense: boolean;
    calendar: boolean;
    household: boolean;
  };
}

export class UnifiedNotificationService {
  private static instance: UnifiedNotificationService;
  private permission: NotificationPermission = 'default';
  private serviceWorkerRegistration: ServiceWorkerRegistration | null = null;
  private pushSubscription: PushSubscription | null = null;
  private settings: NotificationSettings;

  private constructor() {
    this.settings = this.loadSettings();
    this.checkPermission();
    this.initializeForEnvironment();
  }

  static getInstance(): UnifiedNotificationService {
    if (!UnifiedNotificationService.instance) {
      UnifiedNotificationService.instance = new UnifiedNotificationService();
    }
    return UnifiedNotificationService.instance;
  }

  private loadSettings(): NotificationSettings {
    const saved = localStorage.getItem('notification-settings');
    return saved ? JSON.parse(saved) : {
      enabled: true,
      types: {
        message: true,
        chore: true,
        expense: true,
        calendar: true,
        household: true
      }
    };
  }

  private saveSettings(): void {
    localStorage.setItem('notification-settings', JSON.stringify(this.settings));
  }

  private checkPermission(): void {
    if ('Notification' in window) {
      this.permission = Notification.permission;
    }
  }

  private async initializeForEnvironment(): Promise<void> {
    const strategy = pwaDetection.getNotificationStrategy();
    
    if (strategy === 'pwa') {
      await this.initializePWANotifications();
    } else if (strategy === 'web') {
      // Web notifications are ready when permission is granted
    }
  }

  private async initializePWANotifications(): Promise<void> {
    if ('serviceWorker' in navigator) {
      try {
        // Register service worker without forcing updates
        this.serviceWorkerRegistration = await navigator.serviceWorker.register('/sw.js');
        
        await navigator.serviceWorker.ready;
        await this.setupPushSubscription();
      } catch (error) {
        console.error('Failed to initialize PWA notifications:', error);
      }
    }
  }

  private async setupPushSubscription(): Promise<void> {
    if (this.permission !== 'granted') return;
    try {
      await this.subscribeToPush();
    } catch (error) {
      console.error('Could not set up notifications:', error);
    }
  }

  /** Subscribes this device, replacing a subscription made with an older server key. */
  private async subscribeToPush(): Promise<boolean> {
    const pushManager = this.serviceWorkerRegistration?.pushManager;
    if (!pushManager) return false;

    const { publicKey } = await (await fetch('/api/push/public-key')).json();
    if (!publicKey) return false; // The server has notifications turned off.
    const key = this.decodeKey(publicKey);

    let subscription = await pushManager.getSubscription();
    if (subscription && !this.sameKey(subscription.options.applicationServerKey, key)) {
      await subscription.unsubscribe();
      subscription = null;
    }
    subscription ??= await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });

    const response = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(subscription.toJSON()),
    });
    if (!response.ok) return false; // Usually signed out. It runs again after sign-in.
    this.pushSubscription = subscription;
    return true;
  }

  /** Called on sign-out, so the next person on this device does not get your notifications. */
  async forgetDevice(): Promise<void> {
    try {
      const registration = await navigator.serviceWorker?.getRegistration();
      const subscription = await registration?.pushManager?.getSubscription();
      if (!subscription) return;
      await fetch('/api/push/unsubscribe', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ endpoint: subscription.endpoint }),
      });
      this.pushSubscription = null;
    } catch (error) {
      console.error('Could not turn off notifications for this device:', error);
    }
  }

  private decodeKey(base64Url: string): Uint8Array<ArrayBuffer> {
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    const raw = window.atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='));
    return Uint8Array.from(raw, (char) => char.charCodeAt(0));
  }

  private sameKey(current: ArrayBuffer | null, wanted: Uint8Array): boolean {
    if (!current) return false;
    const bytes = new Uint8Array(current);
    return bytes.length === wanted.length && bytes.every((byte, i) => byte === wanted[i]);
  }

  async requestPermission(): Promise<boolean> {
    if (!('Notification' in window)) {
      return false;
    }

    if (this.permission === 'granted') {
      return true;
    }

    if (this.permission === 'denied') {
      return false;
    }

    try {
      const result = await Notification.requestPermission();
      this.permission = result;
      
      if (result === 'granted') {
        // Set up push subscription for PWA after permission granted
        const strategy = pwaDetection.getNotificationStrategy();
        if (strategy === 'pwa') {
          await this.subscribeToPush();
        }
      }
      
      return result === 'granted';
    } catch (error) {
      return false;
    }
  }

  async showNotification(options: NotificationOptions, type: NotificationType = 'message'): Promise<boolean> {
    // Check if notifications are enabled
    if (!this.settings.enabled || !this.settings.types[type]) {
      return false;
    }

    // Check if notifications are supported
    if (!('Notification' in window)) {
      return false;
    }

    // Check permission
    if (this.permission !== 'granted') {
      return false;
    }

    const strategy = pwaDetection.getNotificationStrategy();
    
    if (strategy === 'none') {
      return false; // No notification support for mobile browsers
    }

    const notificationOptions: NotificationOptions = {
      icon: '/icon-192.png',
      badge: '/badge-96.png',
      tag: options.tag || `myroommate-${type}`,
      requireInteraction: false,
      vibrate: [200, 100, 200],
      ...options,
      data: {
        type,
        timestamp: Date.now(),
        ...options.data
      }
    };

    try {
      if (strategy === 'pwa' && this.serviceWorkerRegistration) {
        // Use service worker for PWA
        await this.serviceWorkerRegistration.showNotification(options.title, notificationOptions);
      } else if (strategy === 'web') {
        // Use Web Notification API for browsers
        const notification = new Notification(options.title, notificationOptions);
        
        // Auto-close after 5 seconds for web notifications
        setTimeout(() => {
          notification.close();
        }, 5000);

        notification.onclick = () => {
          window.focus();
          notification.close();
        };
      }
      
      return true;
    } catch (error) {
      console.error('Error showing notification:', error);
      return false;
    }
  }

  // Settings management
  getSettings(): NotificationSettings {
    return { ...this.settings };
  }

  updateSettings(newSettings: Partial<NotificationSettings>): void {
    this.settings = { ...this.settings, ...newSettings };
    this.saveSettings();
  }

  updateTypeSettings(type: NotificationType, enabled: boolean): void {
    this.settings.types[type] = enabled;
    this.saveSettings();
  }

  // Environment and capability information
  getEnvironmentInfo(): {
    strategy: 'pwa' | 'web' | 'none';
    environment: PWAEnvironment;
    permission: NotificationPermission;
    canRequest: boolean;
    isSetup: boolean;
    isMobile: boolean;
    isStandalone: boolean;
    supportLevel: 'full' | 'partial' | 'none';
    requiresInstall: boolean;
  } {
    const env = pwaDetection.getEnvironment();
    const strategy = pwaDetection.getNotificationStrategy();
    const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches;
    
    return {
      strategy,
      environment: env,
      permission: this.permission,
      canRequest: this.permission === 'default' && strategy !== 'none',
      isSetup: this.permission === 'granted' && (strategy !== 'pwa' || this.pushSubscription !== null),
      isMobile,
      isStandalone,
      supportLevel: this.getNotificationSupportLevel(),
      requiresInstall: isMobile && !isStandalone && strategy === 'none'
    };
  }
  
  private getNotificationSupportLevel(): 'full' | 'partial' | 'none' {
    const strategy = pwaDetection.getNotificationStrategy();
    
    if (strategy === 'pwa' && this.permission === 'granted') {
      return 'full'; // Can receive notifications even when closed
    } else if (strategy === 'web' && this.permission === 'granted') {
      return 'partial'; // Can receive notifications while browser is open
    }
    return 'none';
  }

  // Test functionality - sends real push notification through server
  async testNotification(): Promise<boolean> {
    const hasPermission = await this.requestPermission();
    if (!hasPermission) return false;

    // For PWA push notifications, send through server
    if (this.pushSubscription) {
      try {
        const response = await fetch('/api/push/test', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          credentials: 'include'
        });

        if (response.ok) {
          return true;
        }
      } catch (error) {
        console.error('Failed to send test push notification:', error);
      }
    }

    // Fallback to local notification for non-PWA environments
    return this.showNotification({
      title: 'Test Notification',
      body: 'Your notifications are working perfectly!',
      tag: 'test-notification'
    }, 'household');
  }
}

// Export singleton instance
export const unifiedNotifications = UnifiedNotificationService.getInstance();