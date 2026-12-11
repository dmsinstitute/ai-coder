import { setHapticsEnabled } from "./haptics";

// Applies the saved "Vibrate on taps" choice at launch. Imported lazily, like the crash report
// setting, so the persistence graph never runs ahead of the imports `index.ts` orders first.
void import("../persistence/imperative")
  .then(({ loadPreferences }) => loadPreferences())
  .then((preferences) => setHapticsEnabled(preferences.hapticsEnabled !== false))
  .catch((error: unknown) => {
    console.warn("[haptics] could not read the vibration setting", error);
  });
