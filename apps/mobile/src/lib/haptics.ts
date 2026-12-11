import * as ExpoHaptics from "expo-haptics";

export {
  AndroidHaptics,
  ImpactFeedbackStyle,
  NotificationFeedbackType,
} from "expo-haptics";

/**
 * Private fork: every tap vibration goes through here so Settings → Appearance → "Vibrate on taps"
 * can turn them all off. Starts on and follows the saved preference once it loads (see
 * `hapticsPreference.ts`).
 */
let enabled = true;

export function setHapticsEnabled(value: boolean): void {
  enabled = value;
}

export function hapticsEnabled(): boolean {
  return enabled;
}

export function selectionAsync(): Promise<void> {
  return enabled ? ExpoHaptics.selectionAsync() : Promise.resolve();
}

export function impactAsync(style?: ExpoHaptics.ImpactFeedbackStyle): Promise<void> {
  return enabled ? ExpoHaptics.impactAsync(style) : Promise.resolve();
}

export function notificationAsync(type?: ExpoHaptics.NotificationFeedbackType): Promise<void> {
  return enabled ? ExpoHaptics.notificationAsync(type) : Promise.resolve();
}

export function performAndroidHapticsAsync(type: ExpoHaptics.AndroidHaptics): Promise<void> {
  return enabled ? ExpoHaptics.performAndroidHapticsAsync(type) : Promise.resolve();
}
