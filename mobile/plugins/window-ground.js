const { AndroidConfig, withAndroidColors, withAndroidColorsNight, withAndroidStyles } = require('expo/config-plugins');

// What Android paints before the first screen is drawn. Its own default is a
// grey that no screen of the app has. These are `ground` in src/theme/zinc.ts.
const GROUND = { light: '#EFEFED', dark: '#0B0B0C' };

function color(value) {
  return (config) => {
    config.modResults = AndroidConfig.Colors.assignColorValue(config.modResults, { name: 'ground', value });
    return config;
  };
}

module.exports = function withWindowGround(config) {
  config = withAndroidColors(config, color(GROUND.light));
  config = withAndroidColorsNight(config, color(GROUND.dark));
  return withAndroidStyles(config, (next) => {
    // The launch theme too: it comes with Expo's placeholder drawing, which
    // Android 11 and older stretch over the whole screen.
    for (const parent of [AndroidConfig.Styles.getAppThemeGroup(), { name: 'Theme.App.SplashScreen', parent: 'AppTheme' }]) {
      next.modResults = AndroidConfig.Styles.assignStylesValue(next.modResults, {
        add: true,
        parent,
        name: 'android:windowBackground',
        value: '@color/ground',
      });
    }
    return next;
  });
};
