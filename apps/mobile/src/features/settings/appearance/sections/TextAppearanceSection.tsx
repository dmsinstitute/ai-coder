import {
  BASE_FONT_SIZE_STEP,
  MAX_BASE_FONT_SIZE,
  MIN_BASE_FONT_SIZE,
} from "../../../../lib/appearancePreferences";
import { SettingsSection } from "../../components/SettingsSection";
import { useAppearancePreferences } from "../AppearancePreferencesProvider";
import {
  AppearancePreviewSeparator,
  TextAppearancePreview,
} from "../components/AppearancePreviews";
import { FontSizeSliderRow } from "../components/FontSizeSliderRow";
import { SettingsSwitchRow } from "../../components/SettingsSwitchRow";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import * as Exit from "effect/Exit";
import { AsyncResult } from "effect/reactivity";
import { setHapticsEnabled } from "../../../../lib/haptics";
import { mobilePreferencesAtom, updateMobilePreferencesAtom } from "../../../../state/preferences";

export function TextAppearanceSection() {
  const { isReady, appearance, setBaseFontSize, mathRenderingEnabled, setMathRenderingEnabled } =
    useAppearancePreferences();

  return (
    <SettingsSection title="Text">
      <TextAppearancePreview fontSize={appearance.baseFontSize} />
      <AppearancePreviewSeparator />
      <FontSizeSliderRow
        disabled={!isReady}
        icon="textformat.size"
        label="Text size"
        max={MAX_BASE_FONT_SIZE}
        min={MIN_BASE_FONT_SIZE}
        onChange={setBaseFontSize}
        step={BASE_FONT_SIZE_STEP}
        value={appearance.baseFontSize}
        valueLabel={`${appearance.baseFontSize} pt`}
      />
      <SettingsSwitchRow
        disabled={!isReady}
        icon="plusminus"
        label="Render math"
        value={mathRenderingEnabled}
        onValueChange={setMathRenderingEnabled}
      />
      <VibrateOnTapsSetting />
    </SettingsSection>
  );
}

/** Private fork: turns off every tap vibration in the app. */
function VibrateOnTapsSetting() {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomSet(updateMobilePreferencesAtom, { mode: "promiseExit" });
  const ready = AsyncResult.isSuccess(preferences) && !preferences.waiting;
  const enabled = AsyncResult.isSuccess(preferences)
    ? preferences.value.hapticsEnabled !== false
    : true;
  const change = (value: boolean) => {
    setHapticsEnabled(value);
    void savePreferences({ hapticsEnabled: value }).then((exit) => {
      if (Exit.isFailure(exit)) setHapticsEnabled(!value);
    });
  };
  return (
    <SettingsSwitchRow
      disabled={!ready}
      icon="bell.badge"
      label="Vibrate on taps"
      value={enabled}
      onValueChange={change}
    />
  );
}
